import { describe, expect, it } from 'vitest'
import { config as baseConfig } from '#/shared/live/config'
import { createSnapshotService } from '#/shared/live/snapshot-service'
import { createWarApiClient } from '#/shared/live/warapi-client'
import type { FetchResult, WarApiClient } from '#/shared/live/warapi-client'
import type {
  WarApiMapData,
  WarApiWar,
  WarApiWarReport,
} from '#/shared/warapi-types'

const MAPS = ['DeadLandsHex', 'TerminusHex', 'OriginHex']

const REPORT_PREFIX = '/worldconquest/warReport/'

const report = (casualties: number): WarApiWarReport => ({
  totalEnlistments: 10,
  colonialCasualties: casualties,
  wardenCasualties: casualties + 1,
  dayOfWar: 5,
  version: 1,
})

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
  const calls: Array<string> = []
  const state = {
    down: false,
    downRegions: new Set<string>(),
    version: 1,
    delay: null as Promise<void> | null,
    warId: war.warId,
    reportsDown: false,
    casualties: 100,
  }
  const client: WarApiClient = {
    async get<T>(path: string): Promise<FetchResult<T>> {
      calls.push(path)
      if (state.delay) await state.delay
      if (state.down) return { status: 'error', reason: 'HTTP 503' }
      if (path === '/worldconquest/maps') {
        return { status: 'ok', body: MAPS as T }
      }
      if (path === '/worldconquest/war') {
        return { status: 'ok', body: { ...war, warId: state.warId } as T }
      }
      if (path.startsWith(REPORT_PREFIX)) {
        return state.reportsDown
          ? { status: 'error', reason: 'HTTP 503' }
          : { status: 'ok', body: report(state.casualties) as T }
      }
      const region = path.split('/')[3]
      if (state.downRegions.has(region)) {
        return { status: 'error', reason: 'timeout' }
      }
      return { status: 'ok', body: mapData(state.version) as T }
    },
  }
  return { client, calls, state }
}

function setup() {
  const fake = fakeClient()
  const clock = { t: 1_000_000 }
  const service = createSnapshotService({
    client: fake.client,
    config: { ...baseConfig, snapshotTtlMs: 60_000, concurrency: 2 },
    now: () => clock.t,
  })
  const dynamicCalls = () =>
    fake.calls.filter((path) => path.endsWith('/dynamic/public'))
  const reportCalls = () =>
    fake.calls.filter((path) => path.startsWith(REPORT_PREFIX))
  return { ...fake, clock, service, dynamicCalls, reportCalls }
}

describe('snapshot service', () => {
  it('awaits the first refresh and serves every region', async () => {
    const { service, dynamicCalls } = setup()
    const snapshot = await service.getSnapshot()
    expect(snapshot?.regions.map((r) => r.name)).toEqual(MAPS)
    expect(snapshot?.status).toBe('ok')
    expect(snapshot?.regions[0].structures[0].town).toBe('Town')
    expect(dynamicCalls()).toHaveLength(3)
  })

  it('serves from cache while fresh, with no upstream traffic', async () => {
    const { service, calls, clock } = setup()
    await service.getSnapshot()
    const before = calls.length
    clock.t += 30_000
    await service.getSnapshot()
    await service.getStatic()
    expect(calls.length).toBe(before)
  })

  it('refreshes a stale snapshot before returning it', async () => {
    const { service, clock, state, dynamicCalls } = setup()
    await service.getSnapshot()
    state.version = 2
    clock.t += 61_000
    const after = await service.getSnapshot()
    expect(after?.regions[0].version).toBe(2)
    expect(dynamicCalls()).toHaveLength(6)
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
    clock.t += 61_000
    const after = await service.getSnapshot()
    const terminus = after?.regions.find((r) => r.name === 'TerminusHex')
    expect(after?.status).toBe('degraded')
    expect(after?.regions).toHaveLength(3)
    expect(terminus?.stale).toBe(true)
    expect(terminus?.structures).toHaveLength(1)
  })

  it('backs off when the whole shard is down, then recovers', async () => {
    const { service, clock, state, calls } = setup()
    await service.getSnapshot()
    state.down = true
    clock.t += 61_000
    await service.getSnapshot()

    // Inside the backoff window nothing is sent upstream.
    const before = calls.length
    clock.t += 5_000
    const during = await service.getSnapshot()
    expect(calls.length).toBe(before)
    expect(during?.status).toBe('degraded')
    expect(during?.regions).toHaveLength(3)

    state.down = false
    clock.t += 60_000
    const recovered = await service.getSnapshot()
    expect(recovered?.status).toBe('ok')
  })

  it('returns null on a cold start with the War API down', async () => {
    const { service, state } = setup()
    state.down = true
    expect(await service.getSnapshot()).toBeNull()
    expect(await service.getStatic()).toBeNull()
  })

  it('attaches each region war report and refreshes it on its own slower clock', async () => {
    const { service, clock, state, reportCalls } = setup()
    const first = await service.getSnapshot()
    expect(first?.regions.map((r) => r.report)).toEqual(
      MAPS.map(() => ({
        totalEnlistments: 10,
        colonialCasualties: 100,
        wardenCasualties: 101,
        dayOfWar: 5,
        fetchedAt: 1_000_000,
      })),
    )
    expect(reportCalls()).toHaveLength(3)

    // The next map refresh leaves the reports alone.
    state.casualties = 200
    clock.t += 61_000
    const second = await service.getSnapshot()
    expect(second?.regions[0].report?.colonialCasualties).toBe(100)
    expect(reportCalls()).toHaveLength(3)

    clock.t += baseConfig.reportTtlMs
    const third = await service.getSnapshot()
    expect(third?.regions[0].report?.colonialCasualties).toBe(200)
    expect(reportCalls()).toHaveLength(6)
  })

  it('keeps the last good report when the report endpoint fails, without degrading the map', async () => {
    const { service, clock, state } = setup()
    await service.getSnapshot()
    state.reportsDown = true
    clock.t += baseConfig.reportTtlMs + 1
    const after = await service.getSnapshot()
    expect(after?.status).toBe('ok')
    expect(after?.regions[0].stale).toBe(false)
    expect(after?.regions[0].report?.colonialCasualties).toBe(100)
  })

  it('serves the map without reports when they have never loaded', async () => {
    const { service, state } = setup()
    state.reportsDown = true
    const snapshot = await service.getSnapshot()
    expect(snapshot?.status).toBe('ok')
    expect(snapshot?.regions.map((r) => r.report)).toEqual([null, null, null])
  })

  it('drops the previous war reports when the war changes', async () => {
    const { service, clock, state, reportCalls } = setup()
    await service.getSnapshot()
    state.warId = 'war-2'
    state.reportsDown = true
    clock.t += 61_000
    const after = await service.getSnapshot()
    expect(after?.war?.warId).toBe('war-2')
    expect(after?.regions.map((r) => r.report)).toEqual([null, null, null])
    expect(reportCalls()).toHaveLength(6)
  })

  it('does not ask for reports while the shard is failing', async () => {
    const { service, clock, state, reportCalls } = setup()
    await service.getSnapshot()
    state.downRegions = new Set(MAPS)
    clock.t += baseConfig.reportTtlMs + 1
    await service.getSnapshot()
    expect(reportCalls()).toHaveLength(3)
  })

  it('serves static data with labels and layout', async () => {
    const { service } = setup()
    const data = await service.getStatic()
    const dead = data?.regions.find((r) => r.name === 'DeadLandsHex')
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

  it('sends a simple GET with no headers, so the browser skips the CORS preflight', async () => {
    let seen: unknown = 'unset'
    const client = make((url, init) => {
      seen = { url, keys: Object.keys(init) }
      return Promise.resolve({ status: 200, json: () => Promise.resolve(7) })
    })
    expect(await client.get('/p')).toEqual({ status: 'ok', body: 7 })
    expect(seen).toEqual({ url: 'http://x/p', keys: ['signal'] })
  })

  it('reports HTTP errors, network errors and timeouts as results', async () => {
    const http = make(() =>
      Promise.resolve({ status: 503, json: () => Promise.resolve(null) }),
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
