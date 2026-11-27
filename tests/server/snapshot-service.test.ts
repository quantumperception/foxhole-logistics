import { describe, expect, it } from 'vitest'
import { config as baseConfig } from '#/server/config'
import { createSnapshotService } from '#/server/snapshot-service'
import { createWarApiClient } from '#/server/warapi-client'
import type { FetchResult, WarApiClient } from '#/server/warapi-client'
import type { WarApiMapData, WarApiWar } from '#/shared/warapi-types'

const MAPS = ['DeadLandsHex', 'TerminusHex', 'OriginHex']

const war: WarApiWar = {
  warId: 'war-1',
  warNumber: 142,
  winner: 'NONE',
  conquestStartTime: 1,
  conquestEndTime: null,
  resistanceStartTime: null,
  scheduledConquestEndTime: null,
  requiredVictoryTowns: 34,
  shortRequiredVictoryTowns: 0,
}

const mapData = (version: number): WarApiMapData => ({
  regionId: 1,
  scorchedVictoryTowns: 0,
  mapItems: [{ teamId: 'WARDENS', iconType: 56, x: 0.5, y: 0.5, flags: 0 }],
  mapTextItems: [{ text: 'Town', x: 0.5, y: 0.5, mapMarkerType: 'Major' }],
  lastUpdated: 1,
  version,
})

/** Scriptable fake War API that records every request. */
function fakeClient() {
  const calls: Array<{ path: string; etag: string | null }> = []
  const state = {
    down: false,
    downRegions: new Set<string>(),
    version: 1,
    delay: null as Promise<void> | null,
  }
  const client: WarApiClient = {
    async get<T>(path: string, etag?: string | null): Promise<FetchResult<T>> {
      calls.push({ path, etag: etag ?? null })
      if (state.delay) await state.delay
      if (state.down) return { status: 'error', reason: 'HTTP 503' }
      if (path === '/worldconquest/maps') {
        return { status: 'ok', body: MAPS as T, etag: null }
      }
      if (path === '/worldconquest/war') {
        return { status: 'ok', body: war as T, etag: null }
      }
      const region = path.split('/')[3]
      if (state.downRegions.has(region)) {
        return { status: 'error', reason: 'timeout' }
      }
      const current = `"${state.version}"`
      if (etag === current) return { status: 'not-modified' }
      return { status: 'ok', body: mapData(state.version) as T, etag: current }
    },
  }
  return { client, calls, state }
}

function setup() {
  const fake = fakeClient()
  const clock = { t: 1_000_000 }
  const service = createSnapshotService({
    client: fake.client,
    config: { ...baseConfig, snapshotTtlMs: 30_000, concurrency: 2 },
    now: () => clock.t,
  })
  const dynamicCalls = () =>
    fake.calls.filter((c) => c.path.endsWith('/dynamic/public'))
  return { ...fake, clock, service, dynamicCalls }
}

describe('snapshot service', () => {
  it('awaits the first refresh and serves every region', async () => {
    const { service, dynamicCalls } = setup()
    const served = await service.getSnapshot()
    expect(served?.data.regions.map((r) => r.name)).toEqual(MAPS)
    expect(served?.data.status).toBe('ok')
    expect(served?.data.regions[0].structures[0].town).toBe('Town')
    expect(dynamicCalls()).toHaveLength(3)
  })

  it('serves from cache while fresh, with no upstream traffic', async () => {
    const { service, calls, clock } = setup()
    await service.getSnapshot()
    const before = calls.length
    clock.t += 10_000
    await service.getSnapshot()
    await service.getStatic()
    expect(calls.length).toBe(before)
  })

  it('revalidates with ETags when stale and keeps the same snapshot ETag on 304', async () => {
    const { service, clock, dynamicCalls } = setup()
    const first = await service.getSnapshot()
    clock.t += 31_000
    const stale = await service.getSnapshot()
    // Stale-while-revalidate: the old snapshot is returned immediately.
    expect(stale?.etag).toBe(first?.etag)
    await service.idle()
    const conditional = dynamicCalls().slice(3)
    expect(conditional).toHaveLength(3)
    expect(conditional.every((c) => c.etag === '"1"')).toBe(true)
    const after = await service.getSnapshot()
    expect(after?.etag).toBe(first?.etag)
  })

  it('changes the snapshot ETag when a region version changes', async () => {
    const { service, clock, state } = setup()
    const first = await service.getSnapshot()
    state.version = 2
    clock.t += 31_000
    await service.getSnapshot()
    await service.idle()
    const after = await service.getSnapshot()
    expect(after?.etag).not.toBe(first?.etag)
    expect(after?.data.regions[0].version).toBe(2)
  })

  it('runs one refresh for concurrent requests', async () => {
    const { service, state, dynamicCalls } = setup()
    let release = () => {}
    state.delay = new Promise<void>((r) => (release = r))
    const a = service.getSnapshot()
    const b = service.getSnapshot()
    release()
    state.delay = null
    await Promise.all([a, b])
    expect(dynamicCalls()).toHaveLength(3)
  })

  it('keeps the last good data for a failing region and marks it stale', async () => {
    const { service, clock, state } = setup()
    await service.getSnapshot()
    state.downRegions.add('TerminusHex')
    clock.t += 31_000
    await service.getSnapshot()
    await service.idle()
    const after = await service.getSnapshot()
    const terminus = after?.data.regions.find((r) => r.name === 'TerminusHex')
    expect(after?.data.status).toBe('degraded')
    expect(after?.data.regions).toHaveLength(3)
    expect(terminus?.stale).toBe(true)
    expect(terminus?.structures).toHaveLength(1)
    expect(service.health().staleRegions).toBe(1)
  })

  it('backs off when the whole shard is down, then recovers', async () => {
    const { service, clock, state, calls } = setup()
    await service.getSnapshot()
    state.down = true
    clock.t += 31_000
    await service.getSnapshot()
    await service.idle()
    expect(service.health().backoffUntil).toBeGreaterThan(clock.t)

    // Inside the backoff window nothing is sent upstream.
    const before = calls.length
    clock.t += 5_000
    const during = await service.getSnapshot()
    await service.idle()
    expect(calls.length).toBe(before)
    expect(during?.data.status).toBe('degraded')
    expect(during?.data.regions).toHaveLength(3)

    state.down = false
    clock.t += 60_000
    await service.getSnapshot()
    await service.idle()
    const recovered = await service.getSnapshot()
    expect(recovered?.data.status).toBe('ok')
    expect(service.health().backoffUntil).toBe(0)
  })

  it('returns null on a cold start with the War API down', async () => {
    const { service, state } = setup()
    state.down = true
    expect(await service.getSnapshot()).toBeNull()
    expect(await service.getStatic()).toBeNull()
    expect(service.health().hasSnapshot).toBe(false)
  })

  it('serves static data with labels and layout', async () => {
    const { service } = setup()
    const served = await service.getStatic()
    const dead = served?.data.regions.find((r) => r.name === 'DeadLandsHex')
    expect(dead?.displayName).toBe('Deadlands')
    expect(dead?.labels).toEqual([
      { text: 'Town', x: 0.5, y: 0.5, major: true },
    ])
  })
})

describe('war api client', () => {
  const make = (
    fetchImpl: Parameters<typeof createWarApiClient>[0]['fetchImpl'],
  ) => createWarApiClient({ baseUrl: 'http://x', timeoutMs: 20, fetchImpl })

  it('sends If-None-Match and maps 304 to not-modified', async () => {
    let seen: Record<string, string> = {}
    const client = make((_url, init) => {
      seen = init.headers
      return Promise.resolve({
        status: 304,
        headers: { get: () => null },
        json: () => Promise.resolve(null),
      })
    })
    expect(await client.get('/p', '"7"')).toEqual({ status: 'not-modified' })
    expect(seen['If-None-Match']).toBe('"7"')
  })

  it('reports HTTP errors, network errors and timeouts as results', async () => {
    const http = make(() =>
      Promise.resolve({
        status: 503,
        headers: { get: () => null },
        json: () => Promise.resolve(null),
      }),
    )
    expect(await http.get('/p')).toEqual({
      status: 'error',
      reason: 'HTTP 503',
    })

    const net = make(() => Promise.reject(new Error('boom')))
    expect(await net.get('/p')).toEqual({ status: 'error', reason: 'boom' })

    const slow = make(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted')
            e.name = 'AbortError'
            reject(e)
          })
        }),
    )
    expect(await slow.get('/p')).toEqual({ status: 'error', reason: 'timeout' })
  })
})
