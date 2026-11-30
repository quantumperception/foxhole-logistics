import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { railLinkStatus } from '#/shared/rail'
import { blockedPointMask } from '#/shared/planner/control'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { RAIL_APPROX, buildRailGraph } from '#/shared/planner/rail-graph'
import { buildGraph } from '#/shared/planner/road-graph'
import { DETOUR_FACTOR, Router } from '#/shared/planner/router'
import {
  CRATES_PER_CAR,
  carsLoaded,
  pickTrain,
  stationSeconds,
} from '#/shared/planner/trains'
import type { RailLink, RailStation } from '#/shared/rail'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { RawRoads } from '#/shared/planner/road-graph'
import type { RailRoutes } from '#/shared/planner/router'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

/** Road chains every 100 units along y = 0, one per [x0, x1] pair, not joined. */
function roads(...spans: Array<[number, number]>): RawRoads {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const a: Array<number> = []
  const b: Array<number> = []
  for (const [x0, x1] of spans) {
    const base = xs.length
    for (let x = x0; x <= x1; x += 100) {
      xs.push(x)
      ys.push(0)
      if (x > x0) {
        a.push(xs.length - 2)
        b.push(xs.length - 1)
      }
    }
    void base
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(a),
    edgesB: Uint32Array.from(b),
    tiers: new Uint8Array(a.length).fill(3),
  }
}

// Two road networks with no road between them; rail stations at their facing ends.
const islands = buildGraph(roads([0, 400], [2600, 3000]))
const TRUCK = { road: 10, offRoad: 2 }
const STATIONS: Array<RailStation> = [
  { id: 'st-w', wx: 400, wy: 0 },
  { id: 'st-e', wx: 2600, wy: 0 },
  { id: 'st-n', wx: 1500, wy: -800 },
]

const link = (
  id: string,
  from: RailLink['from'],
  to: RailLink['to'],
  points: RailLink['points'] = [],
): RailLink => ({
  id,
  shard: 'able',
  warId: 'w',
  from,
  to,
  points,
  createdAt: 0,
})
const straight = link('straight', { station: 'st-w' }, { station: 'st-e' })
const drawn = link('drawn', { station: 'st-w' }, { station: 'st-e' }, [
  [1500, 300],
])

function router(
  links: Array<RailLink>,
  extra: Partial<RailRoutes> = {},
  stations = STATIONS,
) {
  const network = buildRailGraph(stations, links)
  const r = new Router(islands)
  r.setRail({ network, approxFlag: RAIL_APPROX, ...extra })
  r.add('a', 100, 0)
  r.add('b', 2900, 0)
  for (const s of stations) {
    r.add(s.id, s.wx, s.wy)
    r.addStation(s.id)
  }
  return { r, network }
}

const TRAIN = { speed: 8, stationSec: 100 }

describe('rail routing', () => {
  it('times a straight link with the detour estimate and flags it', () => {
    const j = router([straight]).r.journey('a', 'b', TRUCK, null, TRAIN)
    expect(j.via).toEqual({ from: 'st-w', to: 'st-e', mode: 'rail' })
    const metres = 2200 * METRES_PER_UNIT * DETOUR_FACTOR
    expect(j.railSec).toBeCloseTo(metres / 8 + 200, 3)
    expect(j.portSec).toBe(200)
    expect(j.railApproximate).toBe(true)
  })

  it('times drawn track by its polyline, not as an estimate', () => {
    const j = router([drawn]).r.journey('a', 'b', TRUCK, null, TRAIN)
    const metres = 2 * Math.hypot(1100, 300) * METRES_PER_UNIT
    expect(j.railSec).toBeCloseTo(metres / 8 + 200, 3)
    expect(j.railApproximate).toBe(false)
  })

  it('rides the train only when it is quicker than the road', () => {
    // A road joins the two networks the long way round.
    const detour = buildGraph(roads([0, 3000]))
    const network = buildRailGraph(STATIONS, [straight])
    const r = new Router(detour)
    r.setRail({ network, approxFlag: RAIL_APPROX })
    for (const [id, x] of [
      ['a', 100],
      ['b', 2900],
      ['st-w', 400],
      ['st-e', 2600],
    ] as const) {
      r.add(id, x, 0)
    }
    r.addStation('st-w')
    r.addStation('st-e')
    // Trucks at 10 m/s beat a slow train with long station stops ...
    expect(r.journey('a', 'b', TRUCK, null, TRAIN).via).toBeNull()
    // ... but not a slow truck.
    const crawl = { road: 1, offRoad: 1 }
    expect(r.journey('a', 'b', crawl, null, TRAIN).via?.mode).toBe('rail')
    // Without a train the road is the only way.
    expect(r.journey('a', 'b', crawl).via).toBeNull()
  })

  it('is cut by a blocked point on the line, and closed on enemy ground in safe mode', () => {
    const network = buildRailGraph(STATIONS, [straight])
    const g = network.graph
    const cut = blockedPointMask(g, [{ x: 1500, y: 0, radius: 30 }])
    const blocked = router([straight], { blocked: (v) => cut[v] === 1 }).r
    expect(blocked.journey('a', 'b', TRUCK, null, TRAIN).landSec).toBe(Infinity)
    const enemy = (v: number) => g.xs[v] > 1400 && g.xs[v] < 1600
    const flagged = router([straight], { danger: enemy }).r.journey(
      'a',
      'b',
      TRUCK,
      null,
      TRAIN,
    )
    expect(flagged.enemyGround).toBe(true)
    const safe = router([straight], { danger: enemy, blocked: enemy }).r
    expect(safe.journey('a', 'b', TRUCK, null, TRAIN).via).toBeNull()
  })

  it('joins a branch at a junction on drawn track, but not where tracks only cross', () => {
    // st-w to st-e drawn straight along y = 0; a branch from st-n ends on it at x 1500.
    const main = link('main', { station: 'st-w' }, { station: 'st-e' }, [
      [1500, 0],
    ])
    const branch = link('branch', { station: 'st-n' }, { junction: [1500, 2] })
    const { r } = router([main, branch])
    // st-n has no road, so trucks may guess a straight drive; a fast train beats it.
    const j = r.journey('a', 'st-n', TRUCK, null, {
      speed: 1000,
      stationSec: 0,
    })
    expect(j.via).toEqual({ from: 'st-w', to: 'st-n', mode: 'rail' })
    expect(j.railApproximate).toBe(false)

    // A track from st-n that crosses the main line and ends beyond it never joins it.
    const crossing = link(
      'crossing',
      { station: 'st-n' },
      { junction: [1500, 800] },
    )
    const status = railLinkStatus([main, crossing], STATIONS)
    expect(status.get('crossing')).toEqual({
      ok: false,
      reason: 'junction-off-track',
    })
  })

  it('skips broken links and keeps them broken until fixed', () => {
    const main = link('main', { station: 'st-w' }, { station: 'st-e' }, [
      [1500, 0],
    ])
    const branch = link('branch', { station: 'st-n' }, { junction: [1500, 0] })
    // Without st-e the main line is broken, and so is the branch that ends on it.
    const withoutEast = STATIONS.filter((s) => s.id !== 'st-e')
    const status = railLinkStatus([main, branch], withoutEast)
    expect(status.get('main')).toEqual({ ok: false, reason: 'station-missing' })
    expect(status.get('branch')).toEqual({
      ok: false,
      reason: 'junction-off-track',
    })
    const network = buildRailGraph(withoutEast, [main, branch])
    expect(network.graph.adj.length).toBe(0)
    expect(network.stationVertex.size).toBe(0)
  })
})

describe('trains', () => {
  it('loads only the cars it needs, and station time grows with them', () => {
    const train = pickTrain(data, 'COLONIALS', 4)!
    expect(train.slots).toBe(4 * CRATES_PER_CAR)
    expect(train.speed).toBe(8)
    expect(carsLoaded(train, 30, false)).toBe(1)
    expect(carsLoaded(train, 130, false)).toBe(3)
    expect(carsLoaded(train, 10_000, false)).toBe(4)
    expect(carsLoaded(train, 0, true)).toBe(1)
    expect(stationSeconds(3)).toBeGreaterThan(stationSeconds(1))
    expect(pickTrain(data, 'COLONIALS', 99)!.cars).toBe(14)
  })
})

describe('planning a run by rail', () => {
  const site = (
    id: string,
    x: number,
    iconType: number | null,
    capabilities: Array<string> = [],
  ): PlanSite => ({
    id,
    label: id,
    wx: x,
    wy: 0,
    iconType,
    team: iconType === null ? 'NONE' : 'COLONIALS',
    capabilities,
  })
  const request = (
    over: Partial<PlanRequest['options']> = {},
    links: Array<RailLink> = [straight],
  ): PlanRequest => ({
    goal: { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
    destinationId: 'dest',
    start: null,
    faction: 'COLONIALS',
    transportName: '',
    options: {
      gatherMethod: 'sledgehammer',
      allowMines: false,
      allowMpf: false,
      safeRoutesOnly: true,
      craftFromScratch: true,
      locked: [],
      ...over,
    },
    sites: [
      site('home', 0, 56),
      site('field', 0, 20),
      site('refinery', 100, 17),
      site('factory', 200, 34),
      site('st-w', 400, null, ['Rail station']),
      site('st-e', 2600, null, ['Rail station']),
      site('dest', 3000, 56),
    ],
    blockedPoints: [],
    railLinks: links,
    pickups: [],
    onHand: [],
    agingStockpiles: [],
  })
  const plan = (req: PlanRequest) =>
    planRequest(data, createPlannerCache(islands, null, null), req)

  it('goes truck, train, truck when no road joins the two ends', () => {
    const p = plan(request())
    expect(p.complete).toBe(true)
    expect(p.train?.cars).toBe(4)
    const leg = p.legs.find((l) => l.rail)!
    expect(leg.rail).toMatchObject({
      fromStation: 'st-w',
      toStation: 'st-e',
      cars: 1,
      approximate: true,
    })
    expect(leg.railSec).toBeGreaterThan(0)
    expect(p.totals.railSec).toBeCloseTo(leg.railSec!, 6)
    expect(leg.segments?.map((s) => s.mode)).toEqual(['land', 'rail', 'land'])
    expect(p.warnings.some((w) => w.includes('straight rail links'))).toBe(true)
    // Route options compare it with rail off, which finds no route.
    const off = p.options!.find(
      (o) => !o.rail && o.transportName === p.transport.name,
    )
    expect(off?.complete).toBe(false)
  })

  it('carries a built Large tank on a flatbed car', () => {
    const FALCHION = '85K-b “Falchion”'
    const req = request()
    const p = plan({
      ...req,
      goal: { kind: 'vehicle', vehicle: FALCHION },
      sites: [
        site('components', 0, 21),
        site('refinery', 100, 17),
        site('garage', 200, 12),
        site('st-w', 400, null, ['Rail station']),
        site('st-e', 2600, null, ['Rail station']),
        site('dest', 3000, 56),
      ],
    })
    expect(p.complete).toBe(true)
    const last = p.legs.at(-1)!
    expect(last.rail?.vehicle).toBe(FALCHION)
    expect(last.rail?.cars).toBe(1)
  })

  it('has no route with rail off or without links', () => {
    expect(plan(request({ allowRail: false })).complete).toBe(false)
    expect(plan(request({}, [])).complete).toBe(false)
  })
})
