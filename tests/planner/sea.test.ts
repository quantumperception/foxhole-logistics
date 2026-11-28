import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { planRun } from '#/shared/planner/plan-run'
import { expandRequirements } from '#/shared/planner/requirements'
import { buildGraph } from '#/shared/planner/road-graph'
import { Router } from '#/shared/planner/router'
import { buildSeaRaw, isWaterPixel } from '#/shared/planner/sea-grid'
import type { PlanRunInput, PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { RawRoads } from '#/shared/planner/road-graph'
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
const SHIP = { graph: sea, speed: 8, transferSec: 180 }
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
  const build = (graph = islands, seaOpts: typeof SHIP | null = SHIP) => {
    const router = new Router(graph, undefined, seaOpts)
    router.add('a', 100, 0)
    router.add('b', 2200, 0)
    router.add('port-w', 300, 0)
    router.add('port-e', 2000, 0)
    router.addPort('port-w')
    router.addPort('port-e')
    return router
  }

  it('goes road, ship, road when there is no road between the islands', () => {
    const j = build().journey('a', 'b', TRUCK)
    expect(j.via).toEqual({ from: 'port-w', to: 'port-e' })
    expect(Number.isFinite(j.landSec)).toBe(true)
    // 1700 units of water at 8 m/s plus both transfers.
    const metres = 1700 * METRES_PER_UNIT
    expect(j.seaSec).toBeGreaterThanOrEqual(metres / 8 + 360)
    expect(j.seaSec).toBeLessThan(metres / 8 + 360 + 60)
  })

  it('has no route without ships', () => {
    const j = build(islands, null).journey('a', 'b', TRUCK)
    expect(j.via).toBeNull()
    expect(j.landSec).toBe(Infinity)
  })

  it('draws the sailed stretch as its own segment', () => {
    const p = build().journeyPath('a', 'b', TRUCK)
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
    expect(router.journey('a', 'b', TRUCK).via).toBeNull()
    // A very slow truck makes the lane worth the transfers.
    expect(
      router.journey('a', 'b', { road: 0.5, offRoad: 0.5 }).via,
    ).not.toBeNull()
  })

  it('never reaches a port through a straight-line guess', () => {
    const router = new Router(islands, undefined, SHIP)
    router.add('a', 100, 0)
    router.add('lost', 100, 5000)
    router.add('b', 2200, 0)
    router.add('port-w', 300, 0)
    router.add('port-e', 2000, 0)
    router.addPort('port-w')
    router.addPort('port-e')
    // `lost` is far from any road, so its link to a port would be an estimate.
    expect(router.journey('lost', 'b', TRUCK).via).toBeNull()
  })

  it('ignores a port too far from water', () => {
    const router = new Router(islands, undefined, SHIP)
    router.add('inland', 100, 900)
    router.addPort('inland')
    router.add('port-w', 300, 0)
    router.addPort('port-w')
    expect(router.journey('inland', 'port-w', TRUCK).via).toBeNull()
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
        sea: {
          name: 'Freighter',
          graph: sea,
          speed: 8,
          slots: 60,
          transferSec: 180,
        },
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
        sea: {
          name: 'Freighter',
          graph: sea,
          speed: 8,
          slots: 60,
          transferSec: 180,
        },
      }),
    )
    expect(withSea.totals).toEqual(without.totals)
    expect(withSea.legs.some((l) => l.sea)).toBe(false)
  })
})
