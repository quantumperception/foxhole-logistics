// Aggregates the War API into one snapshot, in the visitor's browser:
// - a fresh snapshot is returned as is (no upstream traffic);
// - otherwise one single-flight refresh runs and the caller waits for it;
// - on upstream failure each region keeps its last good body and is marked stale;
// - when most regions fail, refreshes back off exponentially.

import { buildSnapshot, buildStaticData, toLabels } from '../build-snapshot'
import type { RegionInput } from '../build-snapshot'
import type { RegionLabel, Snapshot, StaticData } from '../snapshot-types'
import type { WarApiMapData, WarApiWar } from '../warapi-types'
import type { LiveConfig } from './config'
import type { WarApiClient } from './warapi-client'

interface CachedBody<T> {
  body: T
  fetchedAt: number
  stale: boolean
}

export interface SnapshotService {
  /** Null only when nothing has ever been fetched and the War API is unreachable. */
  getSnapshot: () => Promise<Snapshot | null>
  getStatic: () => Promise<StaticData | null>
}

async function mapLimit<T, TResult>(
  items: ReadonlyArray<T>,
  limit: number,
  fn: (item: T) => Promise<TResult>,
): Promise<Array<TResult>> {
  const out = new Array<TResult>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  )
  return out
}

export function createSnapshotService(deps: {
  client: WarApiClient
  config: LiveConfig
  now?: () => number
}): SnapshotService {
  const { client, config } = deps
  const now = deps.now ?? (() => Date.now())

  let maps: CachedBody<Array<string>> | null = null
  let war: CachedBody<WarApiWar> | null = null
  const dynamic = new Map<string, CachedBody<WarApiMapData>>()
  const statics = new Map<string, CachedBody<WarApiMapData>>()
  let staticsWarId: string | null = null

  let snapshot: Snapshot | null = null
  let staticData: StaticData | null = null
  let lastRefreshAt: number | null = null
  let failures = 0
  let backoffUntil = 0
  let inflight: Promise<void> | null = null

  const labelsFor = (name: string): Array<RegionLabel> =>
    toLabels(statics.get(name)?.body ?? null)

  async function refreshMaps(): Promise<void> {
    if (maps && now() - maps.fetchedAt < config.staticTtlMs) return
    const res = await client.get<Array<string>>('/worldconquest/maps')
    if (res.status === 'ok' && Array.isArray(res.body)) {
      maps = { body: res.body, fetchedAt: now(), stale: false }
    }
  }

  async function refreshWar(): Promise<void> {
    if (war && now() - war.fetchedAt < config.warTtlMs) return
    const res = await client.get<WarApiWar>('/worldconquest/war')
    if (res.status === 'ok') {
      war = { body: res.body, fetchedAt: now(), stale: false }
    } else if (war) {
      war.stale = true
    }
  }

  async function refreshRegionBody(
    cache: Map<string, CachedBody<WarApiMapData>>,
    name: string,
    path: string,
  ): Promise<boolean> {
    const res = await client.get<WarApiMapData>(path)
    if (res.status === 'ok') {
      cache.set(name, { body: res.body, fetchedAt: now(), stale: false })
      return true
    }
    const prev = cache.get(name)
    if (prev) prev.stale = true
    return false
  }

  async function refreshStatics(names: ReadonlyArray<string>): Promise<void> {
    const warId = war?.body.warId ?? null
    const warChanged = warId !== staticsWarId
    const due = names.filter((name) => {
      const prev = statics.get(name)
      return !prev || warChanged || now() - prev.fetchedAt >= config.staticTtlMs
    })
    if (due.length === 0) return
    await mapLimit(due, config.concurrency, (name) =>
      refreshRegionBody(statics, name, `/worldconquest/maps/${name}/static`),
    )
    staticsWarId = warId
    staticData = null
  }

  function rebuild(names: ReadonlyArray<string>): void {
    const regions: Array<RegionInput> = []
    for (const name of names) {
      const d = dynamic.get(name)
      // A region that has never loaded is omitted; one that loaded once is never dropped.
      if (!d) continue
      regions.push({
        name,
        dynamic: d.body,
        labels: labelsFor(name),
        fetchedAt: d.fetchedAt,
        stale: d.stale,
      })
    }
    if (regions.length === 0) return
    snapshot = buildSnapshot({
      shard: config.shard,
      now: now(),
      war: war?.body ?? null,
      regions,
    })
  }

  async function refresh(): Promise<void> {
    await refreshMaps()
    const names = maps?.body ?? []
    if (names.length === 0) {
      registerOutcome(0, 1)
      return
    }
    await refreshWar()
    await refreshStatics(names)
    const results = await mapLimit(names, config.concurrency, (name) =>
      refreshRegionBody(
        dynamic,
        name,
        `/worldconquest/maps/${name}/dynamic/public`,
      ),
    )
    registerOutcome(results.filter(Boolean).length, names.length)
    rebuild(names)
    lastRefreshAt = now()
  }

  function registerOutcome(ok: number, total: number): void {
    if (ok * 2 >= total) {
      failures = 0
      backoffUntil = 0
      return
    }
    // Most regions failed: back off exponentially instead of hammering a down shard.
    failures += 1
    const delay = Math.min(
      config.backoffMaxMs,
      config.backoffMinMs * 2 ** (failures - 1),
    )
    backoffUntil = now() + delay
  }

  async function ensure(): Promise<void> {
    const fresh =
      lastRefreshAt !== null && now() - lastRefreshAt < config.snapshotTtlMs
    if (fresh || now() < backoffUntil) return
    // Single flight: concurrent callers wait for the same refresh.
    inflight ??= refresh()
      .catch(() => {
        // Keep the last good data; the next call retries.
      })
      .finally(() => {
        inflight = null
      })
    await inflight
  }

  return {
    async getSnapshot() {
      await ensure()
      return snapshot
    },
    async getStatic() {
      await ensure()
      if (!staticData) {
        const names = maps?.body ?? []
        if (names.length === 0 || statics.size === 0) return null
        staticData = buildStaticData(
          names.map((name) => ({ name, labels: labelsFor(name) })),
        )
      }
      return staticData
    },
  }
}
