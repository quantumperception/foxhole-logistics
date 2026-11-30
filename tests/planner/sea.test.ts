import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { planRun } from '#/shared/planner/plan-run'
import { expandRequirements } from '#/shared/planner/requirements'
import { buildGraph } from '#/shared/planner/road-graph'
import { Router } from '#/shared/planner/router'
import type { SeaNetwork } from '#/shared/planner/router'
import { buildSeaRaw, isWaterPixel } from '#/shared/planner/sea-grid'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanRunInput, PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { RawRoads } from '#/shared/planner/road-graph'
import type { Vessel } from '#/shared/planner/vessels'
import type { SeaRaster } from '#/shared/planner/sea-grid'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

/** A straight chain of vertices every `step` units along y, from x0 to x1. */
function chain(x0: number, x1: number, y: number, step: number, tier: number) {
  const points: Array<[number, number]> = []
  for (let x = x0; x <= x1; x += step) points.push([x, y])
  const edges = points.slice(1).map((_, i) => [i, i + 1, tier] as const)
  return { points, edges }
}

function raw(parts: Array<ReturnType<typeof chain>>): RawRoads {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const a: Array<number> = []
  const b: Array<number> = []
  const t: Array<number> = []
  for (const part of parts) {
    const base = xs.length
    for (const [x, y] of part.points) {
      xs.push(x)
      ys.push(y)
    }
    for (const [i, j, tier] of part.edges) {
      a.push(base + i)
      b.push(base + j)
      t.push(tier)
    }
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(a),
    edgesB: Uint32Array.from(b),
    tiers: Uint8Array.from(t),
  }
}

describe('sea grid', () => {
  const raster = (rows: Array<string>): SeaRaster => {
    const height = rows.length
    const width = rows[0].length
    return {
      width,
      height,
      originX: 100,
      originY: 200,
      water: Uint8Array.from(
        rows
          .join('')
          .split('')
          .map((c) => (c === '~' ? 1 : 0)),
      ),
      covered: new Uint8Array(width * height).fill(1),
    }
  }

  // Colours sampled from public/map/regions/*.webp (region, x, y).
  it.each([
    ['sea, Oarbreaker 223,100', 166, 174, 169],
    ['sea, Tempest Island 264,100', 166, 174, 169],
    ['river, Linn of Mercy 756,100', 166, 174, 171],
  ])('treats %s as water', (_, r, g, b) => {
    expect(isWaterPixel(r, g, b)).toBe(true)
  })

  it.each([
    ['snow, Reaching Trail 223,100', 206, 207, 200],
    ['snow, Reaching Trail 264,100', 205, 208, 200],
    ['snow, Mooring County 305,100', 203, 207, 197],
    ['snow, Mooring County 510,100', 207, 205, 199],
    ['snow, Stonecradle 305,100', 205, 201, 184],
    ['tan ground, Deadlands 387,211', 177, 163, 138],
    ['dark ground, Tempest Island 715,248', 166, 154, 131],
    ['pale ground, Farranac Coast 633,359', 187, 174, 146],
  ])('does not treat %s as water', (_, r, g, b) => {
    expect(isWaterPixel(r, g, b)).toBe(false)
  })

  it('makes one vertex per water cell, at world coordinates', () => {
    const g = buildSeaRaw(raster(['~~##', '~~##', '####', '####']), {
      cell: 2,
      minWater: 1,
    })
    expect(g.xs).toHaveLength(1)
    expect([g.xs[0], g.ys[0]]).toEqual([101, 201])
  })

  it('does not cut the corner of a land cell', () => {
    // Water at top-left and bottom-right only: they touch diagonally across land.
    const diagonal = buildSeaRaw(raster(['~~##', '~~##', '##~~', '##~~']), {
      cell: 2,
      minWater: 1,
    })
    expect(diagonal.xs).toHaveLength(2)
    expect(diagonal.edgesA).toHaveLength(0)
    // With the corner open the diagonal is allowed.
    const open = buildSeaRaw(raster(['~~~~', '~~~~', '~~~~', '~~~~']), {
      cell: 2,
      minWater: 1,
    })
    expect(open.xs).toHaveLength(4)
    expect(open.edgesA).toHaveLength(6)
  })

  it('ignores cells that are not fully drawn or not watery enough', () => {
    const r = raster(['~~~~', '~~~~', '~~~~', '~~~~'])
    r.covered[0] = 0
    r.water[10] = 0
    const g = buildSeaRaw(r, { cell: 2, minWater: 1 })
    expect(g.xs).toHaveLength(2)
    const loose = buildSeaRaw(raster(['~~~~', '~~~~', '~~~~', '~#~~']), {
      cell: 2,
      minWater: 0.75,
    })
    expect(loose.xs).toHaveLength(4)
  })
})

// Two islands with no road between them, and a sea lane joining their seaports.
const west = chain(0, 300, 0, 100, 3)
const east = chain(2000, 2300, 0, 100, 3)
const lane = chain(0, 2300, 100, 100, 0)
const islands = buildGraph(raw([west, east]))
const sea = buildGraph(raw([lane]))
const SEA = { graph: sea }
const SHIP = { speed: 8 }
const FREIGHTER: Vessel = {
  name: 'Freighter',
  type: 'Freighter',
  speed: 8,
  slots: 60,
}
const TRUCK = { road: 10, offRoad: 2 }

const site = (
  id: string,
  x: number,
  iconType: number,
  team: PlanSite['team'] = 'COLONIALS',
): PlanSite => ({
  id,
  label: id,
  wx: x,
  wy: 0,
  iconType,
  team,
  capabilities: [],
})

describe('router by sea', () => {
  const build = (graph = islands, seaOpts: typeof SEA | null = SEA) => {
    const router = new Router(graph, undefined, seaOpts)
    router.add('a', 100, 0)
    router.add('b', 2200, 0)
    router.add('port-w', 300, 0)
    router.add('port-e', 2000, 0)
    router.addPort('port-w', 180)
    router.addPort('port-e', 180)
    return router
  }

  it('goes road, ship, road when there is no road between the islands', () => {
    const j = build().journey('a', 'b', TRUCK, SHIP)
    expect(j.via).toEqual({ from: 'port-w', to: 'port-e', mode: 'sea' })
    expect(Number.isFinite(j.landSec)).toBe(true)
    // 1700 units of water at 8 m/s plus both transfers.
    const metres = 1700 * METRES_PER_UNIT
    expect(j.seaSec).toBeGreaterThanOrEqual(metres / 8 + 360)
    expect(j.seaSec).toBeLessThan(metres / 8 + 360 + 60)
  })

  it('has no route without ships', () => {
    const j = build(islands, null).journey('a', 'b', TRUCK, SHIP)
    expect(j.via).toBeNull()
    expect(j.landSec).toBe(Infinity)
  })

  it('draws the sailed stretch as its own segment', () => {
    const p = build().journeyPath('a', 'b', TRUCK, SHIP)
    expect(p.segments.map((s) => s.mode)).toEqual(['land', 'sea', 'land'])
    expect(p.segments[1].metres).toBeGreaterThan(1600 * METRES_PER_UNIT)
    expect(p.metres).toBeCloseTo(
      p.segments.reduce((m, s) => m + s.metres, 0),
      6,
    )
  })

  it('prefers the road when the road is quicker', () => {
    // One mainland road with the sea lane alongside: a truck beats the ship's loading.
    const main = buildGraph(raw([chain(0, 2300, 0, 100, 3)]))
    const router = build(main)
    expect(router.journey('a', 'b', TRUCK, SHIP).via).toBeNull()
    // A very slow truck makes the lane worth the transfers.
    expect(
      router.journey('a', 'b', { road: 0.5, offRoad: 0.5 }, SHIP).via,
    ).not.toBeNull()
  })

  it('never reaches a port through a straight-line guess', () => {
    const router = new Router(islands, undefined, SEA)
    router.add('a', 100, 0)
    router.add('lost', 100, 5000)
    router.add('b', 2200, 0)
    router.add('port-w', 300, 0)
    router.add('port-e', 2000, 0)
    router.addPort('port-w', 180)
    router.addPort('port-e', 180)
    // `lost` is far from any road, so its link to a port would be an estimate.
    expect(router.journey('lost', 'b', TRUCK, SHIP).via).toBeNull()
  })

  it('ignores a port too far from water', () => {
    const router = new Router(islands, undefined, SEA)
    router.add('inland', 100, 900)
    router.addPort('inland', 180)
    router.add('port-w', 300, 0)
    router.addPort('port-w', 180)
    expect(router.journey('inland', 'port-w', TRUCK, SHIP).via).toBeNull()
  })
})

describe('run planning by sea', () => {
  const sites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('factory', 200, 34),
    site('port-w', 300, 52),
    site('port-e', 2000, 52),
    site('port-enemy', 2100, 52, 'WARDENS'),
    site('dest', 2300, 56),
  ]
  const run = (over: Partial<PlanRunInput> = {}): PlanRunInput => ({
    graph: islands,
    sites,
    destinationId: 'dest',
    start: null,
    requirements: expandRequirements(
      data,
      { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
      {
        faction: 'COLONIALS',
        gatherMethod: 'sledgehammer',
        allowMines: false,
        allowMpf: false,
        locked: new Set(),
        pinnedCapabilities: new Set(),
      },
    ),
    faction: 'COLONIALS',
    transport: { name: 'truck', speed: TRUCK, slots: 15 },
    drivenSpeed: null,
    ...over,
  })

  it('reports no land route to an island when ships are off', () => {
    const plan = planRun(run())
    expect(plan.complete).toBe(false)
    expect(plan.noLandRoute).toBe(true)
  })

  it('ferries the supplies between friendly seaports', () => {
    const plan = planRun(
      run({
        sea: SEA,
        ship: FREIGHTER,
      }),
    )
    expect(plan.ok).toBe(true)
    expect(plan.complete).toBe(true)
    expect(plan.steps.at(-1)?.siteId).toBe('dest')
    const sailed = plan.legs.filter((l) => l.sea)
    expect(sailed).toHaveLength(1)
    expect(sailed[0].sea).toMatchObject({
      fromPort: 'port-w',
      toPort: 'port-e',
      ship: 'Freighter',
      loads: 1,
    })
    expect(sailed[0].segments?.map((s) => s.mode)).toEqual([
      'land',
      'sea',
      'land',
    ])
    // The enemy port between the two is never used.
    expect(JSON.stringify(sailed[0].sea)).not.toContain('port-enemy')
    expect(plan.warnings.join(' ')).toContain('sail')
    // Land legs carry no sea details.
    expect(plan.legs.filter((l) => !l.sea).every((l) => !l.segments)).toBe(true)
  })

  it('leaves land-only plans exactly as they were', () => {
    const roadsOnly = buildGraph(raw([chain(0, 1000, 0, 100, 3)]))
    const base = [
      site('field', 0, 20, 'NONE'),
      site('refinery', 200, 17),
      site('factory', 300, 34),
      site('dest', 1000, 56),
    ]
    const without = planRun(run({ graph: roadsOnly, sites: base }))
    const withSea = planRun(
      run({
        graph: roadsOnly,
        sites: base,
        sea: SEA,
        ship: FREIGHTER,
      }),
    )
    expect(withSea.totals).toEqual(without.totals)
    expect(withSea.legs.some((l) => l.sea)).toBe(false)
  })
})

describe('ports, docks and enemy coast', () => {
  const BARGE: Vessel = {
    name: 'Barge',
    type: 'Barge',
    speed: 5.5,
    slots: 15,
  }
  const LIGHT_FREIGHTER: Vessel = {
    name: 'Light Freighter',
    type: 'Light Freighter',
    speed: 6.63,
    slots: 62,
  }
  const supplies = (pinned: Array<string> = []) =>
    expandRequirements(
      data,
      { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
      {
        faction: 'COLONIALS',
        gatherMethod: 'sledgehammer',
        allowMines: false,
        allowMpf: false,
        locked: new Set(),
        pinnedCapabilities: new Set(pinned),
      },
    )
  const base = (over: Partial<PlanRunInput>): PlanRunInput => ({
    graph: islands,
    sea: SEA,
    ship: FREIGHTER,
    sites: [],
    destinationId: 'dest',
    start: null,
    requirements: supplies(),
    faction: 'COLONIALS',
    transport: { name: 'truck', speed: TRUCK, slots: 15 },
    drivenSpeed: null,
    ...over,
  })
  const westSites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('factory', 200, 34),
    site('port-w', 300, 52),
    site('dest', 2300, 56),
  ]
  const pinned = (id: string, x: number, caps: Array<string>): PlanSite => ({
    ...site(id, x, 0),
    iconType: null,
    capabilities: caps,
  })

  it('uses a pinned dock as a port, with its slower loading', () => {
    const plan = planRun(
      base({ sites: [...westSites, pinned('my-dock', 2000, ['Dock'])] }),
    )
    expect(plan.complete).toBe(true)
    const leg = plan.legs.find((l) => l.sea)!
    expect(leg.sea).toMatchObject({
      toPort: 'my-dock',
      fromKind: 'seaport',
      toKind: 'dock',
      portSec: 180 + 270,
      landOnlySec: null,
      enemyCoast: false,
    })
    expect(leg.sailSec).toBeGreaterThan(450)
    expect(plan.totals.sailSec).toBeCloseTo(leg.sailSec!, 6)
  })

  it('does not use a pinned site that is not a dock', () => {
    const plan = planRun(
      base({ sites: [...westSites, pinned('shed', 2000, ['Garage'])] }),
    )
    expect(plan.complete).toBe(false)
    expect(plan.legs.some((l) => l.sea)).toBe(false)
  })

  it('sails slower ships for longer', () => {
    const sites = [...westSites, site('port-e', 2000, 52)]
    const fast = planRun(base({ sites }))
    const slow = planRun(base({ sites, ship: BARGE }))
    expect(slow.totals.sailSec!).toBeGreaterThan(fast.totals.sailSec!)
  })

  const FALCHION = '85K-b “Falchion”'
  const vehicleRun = (
    ship: Vessel,
    sites: Array<PlanSite>,
    drivenVehicle: PlanRunInput['drivenVehicle'] = data.vehicles.find(
      (v) => v.name === FALCHION,
    ),
  ) =>
    planRun(
      base({
        ship,
        requirements: expandRequirements(
          data,
          { kind: 'vehicle', vehicle: FALCHION },
          {
            faction: 'COLONIALS',
            gatherMethod: 'sledgehammer',
            allowMines: false,
            allowMpf: false,
            locked: new Set(),
            pinnedCapabilities: new Set(),
          },
        ),
        sites,
        drivenSpeed: { road: 5, offRoad: 2 },
        drivenVehicle,
      }),
    )
  // The tank is built on the west island and must cross to the east one.
  const builtWest = [
    site('components', 0, 21, 'NONE'),
    site('refinery', 100, 17),
    site('garage', 200, 12),
    site('port-w', 300, 52),
    site('port-e', 2000, 52),
    site('dest', 2300, 56),
  ]
  // The materials cross and the tank is built on the east island.
  const builtEast = [
    site('components', 0, 21, 'NONE'),
    site('refinery', 100, 17),
    site('port-w', 300, 52),
    site('port-e', 2000, 52),
    site('garage', 2200, 12),
    site('dest', 2300, 56),
  ]

  it('sails a Large tank on a Barge or a Freighter', () => {
    for (const ship of [BARGE, FREIGHTER]) {
      const plan = vehicleRun(ship, builtWest)
      expect(plan.complete).toBe(true)
      expect(plan.legs.at(-1)?.sea?.ship).toBe(ship.name)
    }
  })

  it('does not sail a built vehicle on a ship that cannot carry it', () => {
    const light = vehicleRun(LIGHT_FREIGHTER, builtWest)
    expect(light.complete && light.ok).toBe(false)
    const unpackageable = vehicleRun(FREIGHTER, builtWest, {
      name: 'Big Tank',
      shippableSize: 'Unpackageable',
    })
    expect(unpackageable.complete && unpackageable.ok).toBe(false)
    const unknown = vehicleRun(FREIGHTER, builtWest, null)
    expect(unknown.complete && unknown.ok).toBe(false)
  })

  it('names the vehicle a ship leaves to be driven', () => {
    const light = vehicleRun(LIGHT_FREIGHTER, builtEast)
    expect(light.complete).toBe(true)
    expect(light.warnings).toContain(
      `Light Freighter cannot carry vehicles, so ${FALCHION} is driven once it is built.`,
    )
    const big = vehicleRun(FREIGHTER, builtEast, {
      name: 'Big Tank',
      shippableSize: 'Unpackageable',
    })
    expect(big.warnings).toContain(
      'Freighter only carries Medium or Large vehicles and Big Tank is Unpackageable, so Big Tank is driven once it is built.',
    )
    const fits = vehicleRun(FREIGHTER, builtEast)
    expect(fits.warnings.some((w) => w.includes('is driven once'))).toBe(false)
  })

  describe('enemy coast', () => {
    const router = (network: typeof SEA & Partial<SeaNetwork>) => {
      const r = new Router(islands, undefined, network)
      r.add('a', 100, 0)
      r.add('b', 2200, 0)
      r.add('port-w', 300, 0)
      r.add('port-e', 2000, 0)
      r.addPort('port-w', 180)
      r.addPort('port-e', 180)
      return r
    }
    const midLane = (v: number) => sea.xs[v] >= 1000 && sea.xs[v] <= 1200
    const nearEastPort = (v: number) => sea.xs[v] >= 1900

    it('flags a route that passes it', () => {
      const j = router({ ...SEA, danger: midLane }).journey(
        'a',
        'b',
        TRUCK,
        SHIP,
      )
      expect(j.via).not.toBeNull()
      expect(j.enemyCoast).toBe(true)
    })

    it('closes it to ships in safe mode', () => {
      const j = router({ ...SEA, danger: midLane, blocked: midLane }).journey(
        'a',
        'b',
        TRUCK,
        SHIP,
      )
      expect(j.via).toBeNull()
      expect(j.landSec).toBe(Infinity)
    })

    it('still lets a port inside it load and unload', () => {
      const j = router({
        ...SEA,
        danger: nearEastPort,
        blocked: nearEastPort,
      }).journey('a', 'b', TRUCK, SHIP)
      expect(j.via).toEqual({ from: 'port-w', to: 'port-e', mode: 'sea' })
      expect(j.enemyCoast).toBe(false)
    })
  })
})

describe('route options for a run across water', () => {
  const sites = (enemyAt: number | null) => [
    site('home', 0, 56),
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('factory', 200, 34),
    site('port-w', 300, 52),
    site('port-e', 2000, 52),
    site('dest', 2300, 56),
    ...(enemyAt === null
      ? []
      : [{ ...site('enemy', enemyAt, 56, 'WARDENS'), wy: 150 }]),
  ]
  const request = (
    over: Partial<PlanRequest['options']> = {},
    enemyAt: number | null = null,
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
    sites: sites(enemyAt),
    blockedPoints: [],
    pickups: [],
    onHand: [],
    agingStockpiles: [],
  })
  const plan = (req: PlanRequest) =>
    planRequest(data, createPlannerCache(islands, sea, null), req)

  it('compares trucks and ships, and road only finds no route', () => {
    const p = plan(request())
    expect(p.complete).toBe(true)
    expect(p.comparison).toBe('done')
    const current = p.options!.find((o) => o.current)!
    expect(current.shipName).not.toBeNull()
    const roadOnly = p.options!.filter((o) => o.shipName === null)
    expect(roadOnly.length).toBeGreaterThan(0)
    expect(roadOnly.every((o) => !o.complete)).toBe(true)
    // Ships can do it, so nothing beats the current plan by a different category.
    expect(p.recommendation?.reason ?? '').not.toContain('whole run')
  })

  it('recommends ships when they are turned off and the run needs them', () => {
    const p = plan(request({ allowSea: false }))
    expect(p.complete).toBe(false)
    expect(p.recommendation?.optionId).toMatch(/\|(?!land)/)
  })

  it('skips the comparison when asked not to compare', () => {
    const p = plan(request({ compare: 'off' }))
    expect(p.comparison).toBe('off')
    expect(p.options).toBeUndefined()
  })

  it('keeps ships off enemy coast in safe mode, and says what allowing it gives', () => {
    const safe = plan(request({}, 1100))
    expect(safe.complete).toBe(false)
    expect(safe.unsafeInfo?.complete).toBe(true)
    const open = plan(request({ safeRoutesOnly: false }, 1100))
    expect(open.complete).toBe(true)
    expect(open.legs.some((l) => l.sea?.enemyCoast)).toBe(true)
    expect(open.warnings.join(' ')).toContain('enemy-held coast')
    expect(open.unsafeInfo).toBeNull()
  })
})

describe('straight-line guesses and open water', () => {
  // Two islands of land cells with a strait of water between them; no roads anywhere.
  const CELL = 10
  const rows = Array.from({ length: 4 }, () => `####${'~'.repeat(16)}####`)
  const width = rows[0].length * CELL
  const height = rows.length * CELL
  const water = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      water[y * width + x] =
        rows[Math.floor(y / CELL)][Math.floor(x / CELL)] === '~' ? 1 : 0
    }
  }
  const strait = buildGraph(
    buildSeaRaw(
      {
        width,
        height,
        originX: 0,
        originY: 0,
        water,
        covered: new Uint8Array(width * height).fill(1),
      },
      { cell: CELL, minWater: 1 },
    ),
  )
  const crawl = { road: 1, offRoad: 1 }
  const router = (cell: number | undefined) => {
    const r = new Router(null, undefined, { graph: strait, cell })
    r.add('west', 5, 20)
    r.add('east', 235, 20)
    r.add('west-port', 38, 20)
    r.add('east-port', 202, 20)
    r.add('west-inland', 5, 35)
    r.addPort('west-port', 180)
    r.addPort('east-port', 180)
    return r
  }

  it('does not drive a straight-line guess across open water', () => {
    const r = router(CELL)
    expect(r.cost('west', 'east').roadCost).toBe(Infinity)
    // A guess over land stays a guess.
    expect(Number.isFinite(r.cost('west', 'west-inland').roadCost)).toBe(true)
    expect(r.cost('west', 'west-inland').approximate).toBe(true)
  })

  it('reaches ports over dry straight-line guesses and sails across', () => {
    const j = router(CELL).journey('west', 'east', crawl, { speed: 1 })
    expect(j.via).toEqual({ from: 'west-port', to: 'east-port', mode: 'sea' })
    expect(j.approximate).toBe(true)
  })

  it('never uses guesses to reach a port without the water grid', () => {
    const r = router(undefined)
    expect(r.journey('west', 'east', crawl, { speed: 1 }).via).toBeNull()
    expect(r.reachesPort('west')).toBe(false)
  })

  it('tells the user to pin a dock when the destination reaches no port', () => {
    const plan = planRun({
      graph: islands,
      sea: SEA,
      ship: FREIGHTER,
      sites: [
        site('field', 0, 20, 'NONE'),
        site('refinery', 100, 17),
        site('factory', 200, 34),
        site('port-w', 300, 52),
        site('dest', 2300, 56),
      ],
      destinationId: 'dest',
      start: null,
      requirements: expandRequirements(
        data,
        { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
        {
          faction: 'COLONIALS',
          gatherMethod: 'sledgehammer',
          allowMines: false,
          allowMpf: false,
          locked: new Set(),
          pinnedCapabilities: new Set(),
        },
      ),
      faction: 'COLONIALS',
      transport: { name: 'truck', speed: TRUCK, slots: 15 },
      drivenSpeed: null,
    })
    expect(plan.complete).toBe(false)
    expect(plan.missing.join(' ')).toContain('pin a dock')
  })
})
