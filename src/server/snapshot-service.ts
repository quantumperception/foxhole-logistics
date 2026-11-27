// Aggregates the War API into one snapshot with lazy stale-while-revalidate:
// - fresh cache is served as is (no upstream traffic while nobody is looking);
// - stale cache is served immediately and one single-flight refresh starts;
// - on upstream failure each region keeps its last good body and is marked stale.

import {
  buildSnapshot,
  buildStaticData,
  snapshotEtag,
  toLabels,
} from '../shared/build-snapshot'
import type { RegionInput } from '../shared/build-snapshot'
import type {
  RegionLabel,
  Snapshot,
  StaticData,
} from '../shared/snapshot-types'
import type { WarApiMapData, WarApiWar } from '../shared/warapi-types'
import type { ServerConfig } from './config'
import type { WarApiClient } from './warapi-client'

interface CachedBody<T> {
  body: T
  etag: string | null
  fetchedAt: number
  stale: boolean
}

export interface Served<T> {
  data: T
  etag: string
  json: string
}

export interface SnapshotService {
  /** Null only when nothing has ever been fetched and the War API is unreachable. */
  getSnapshot: () => Promise<Served<Snapshot> | null>
  getStatic: () => Promise<Served<StaticData> | null>
  /** Resolves when the refresh currently in flight (if any) has finished. */
  idle: () => Promise<void>
  health: () => {
    hasSnapshot: boolean
    lastRefreshAt: number | null
    lastError: string | null
    backoffUntil: number
    regions: number
    staleRegions: number
  }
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
  config: ServerConfig
  now?: () => number
}): SnapshotService {
  const { client, config } = deps
  const now = deps.now ?? (() => Date.now())

  let maps: CachedBody<Array<string>> | null = null
  let war: CachedBody<WarApiWar> | null = null
  const dynamic = new Map<string, CachedBody<WarApiMapData>>()
  const statics = new Map<string, CachedBody<WarApiMapData>>()
  let staticsWarId: string | null = null

  let served: Served<Snapshot> | null = null
  let servedStatic: Served<StaticData> | null = null
  let lastRefreshAt: number | null = null
  let lastError: string | null = null
  let failures = 0
  let backoffUntil = 0
  let inflight: Promise<void> | null = null

  const labelsFor = (name: string): Array<RegionLabel> =>
    toLabels(statics.get(name)?.body ?? null)

  async function refreshMaps(): Promise<void> {
    if (maps && now() - maps.fetchedAt < config.staticTtlMs) return
    const res = await client.get<Array<string>>('/worldconquest/maps')
    if (res.status === 'ok' && Array.isArray(res.body)) {
      maps = { body: res.body, etag: null, fetchedAt: now(), stale: false }
    } else if (res.status === 'error') {
      lastError = `maps: ${res.reason}`
    }
  }

  async function refreshWar(): Promise<void> {
    if (war && now() - war.fetchedAt < config.warTtlMs) return
    const res = await client.get<WarApiWar>('/worldconquest/war')
    if (res.status === 'ok') {
      war = { body: res.body, etag: null, fetchedAt: now(), stale: false }
    } else if (res.status === 'error') {
      lastError = `war: ${res.reason}`
      if (war) war.stale = true
    }
  }

  async function refreshRegionBody(
    cache: Map<string, CachedBody<WarApiMapData>>,
    name: string,
    path: string,
  ): Promise<boolean> {
    const prev = cache.get(name)
    const res = await client.get<WarApiMapData>(path, prev?.etag)
    if (res.status === 'ok') {
      cache.set(name, {
        body: res.body,
        etag: res.etag,
        fetchedAt: now(),
        stale: false,
      })
      return true
    }
    if (res.status === 'not-modified' && prev) {
      prev.fetchedAt = now()
      prev.stale = false
      return true
    }
    if (prev) prev.stale = true
    if (res.status === 'error') lastError = `${name}: ${res.reason}`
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
    servedStatic = null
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
    const data = buildSnapshot({
      shard: config.shard,
      now: now(),
      war: war?.body ?? null,
      regions,
    })
    served = { data, etag: snapshotEtag(data), json: JSON.stringify(data) }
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
    const ok = results.filter(Boolean).length
    registerOutcome(ok, names.length)
    rebuild(names)
    lastRefreshAt = now()
  }

  function registerOutcome(ok: number, total: number): void {
    if (ok * 2 >= total) {
      failures = 0
      backoffUntil = 0
      if (ok === total) lastError = null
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

  function startRefresh(): Promise<void> {
    inflight ??= refresh()
      .catch((err: unknown) => {
        lastError = err instanceof Error ? err.message : 'refresh failed'
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  const isFresh = () =>
    lastRefreshAt !== null && now() - lastRefreshAt < config.snapshotTtlMs

  async function ensure(): Promise<void> {
    if (isFresh()) return
    if (now() < backoffUntil) return
    if (served) {
      // Stale-while-revalidate: answer now, refresh in the background.
      void startRefresh()
      return
    }
    await startRefresh()
  }

  return {
    async getSnapshot() {
      await ensure()
      return served
    },
    async getStatic() {
      await ensure()
      if (!servedStatic) {
        const names = maps?.body ?? []
        if (names.length === 0 || statics.size === 0) return null
        const data = buildStaticData(
          names.map((name) => ({ name, labels: labelsFor(name) })),
        )
        const json = JSON.stringify(data)
        servedStatic = {
          data,
          json,
          etag: `"s-${staticsWarId ?? 'nowar'}-${json.length}"`,
        }
      }
      return servedStatic
    },
    idle: () => inflight ?? Promise.resolve(),
    health: () => ({
      hasSnapshot: served !== null,
      lastRefreshAt,
      lastError,
      backoffUntil,
      regions: dynamic.size,
      staleRegions: [...dynamic.values()].filter((d) => d.stale).length,
    }),
  }
}
