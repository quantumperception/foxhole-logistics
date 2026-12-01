import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { blockedMask, nearestControlPoints } from '#/shared/planner/control'
import { planRun } from '#/shared/planner/plan-run'
import { expandRequirements } from '#/shared/planner/requirements'
import {
  ROADS_MAGIC,
  buildGraph,
  nearestVertex,
  parseRoads,
  pathTo,
  shortestPaths,
} from '#/shared/planner/road-graph'
import { Router, travelSeconds } from '#/shared/planner/router'
import type { PlanRunInput, PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ExpandOptions } from '#/shared/planner/requirements'
import type { RawRoads } from '#/shared/planner/road-graph'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

/** Road graph from points and [a, b, tier] edges. */
function roads(
  points: Array<[number, number]>,
  edges: Array<[number, number, number]>,
): RawRoads {
  return {
    xs: Float32Array.from(points.map((p) => p[0])),
    ys: Float32Array.from(points.map((p) => p[1])),
    edgesA: Uint32Array.from(edges.map((e) => e[0])),
    edgesB: Uint32Array.from(edges.map((e) => e[1])),
    tiers: Uint8Array.from(edges.map((e) => e[2])),
  }
}

// A straight west-east road, vertices every 100 units from x=0 to x=1000, plus a long
// southern detour from x=400 to x=600 that avoids the vertex at x=500.
const linePoints: Array<[number, number]> = [
  ...Array.from({ length: 11 }, (_, i): [number, number] => [i * 100, 0]),
  [400, 300],
  [600, 300],
]
const lineEdges: Array<[number, number, number]> = [
  ...Array.from({ length: 10 }, (_, i): [number, number, number] => [
    i,
    i + 1,
    3,
  ]),
  [4, 11, 3],
  [11, 12, 3],
  [12, 6, 3],
]
const graph = buildGraph(roads(linePoints, lineEdges))
const SPEED = { road: 10, offRoad: 2 }

const site = (
  id: string,
  x: number,
  iconType: number | null,
  team: PlanSite['team'] = 'COLONIALS',
  capabilities: Array<string> = [],
): PlanSite => ({ id, label: id, wx: x, wy: 0, iconType, team, capabilities })

const opts = (over: Partial<ExpandOptions> = {}): ExpandOptions => ({
  faction: 'COLONIALS',
  gatherMethod: 'sledgehammer',
  allowMines: false,
  allowMpf: false,
  locked: new Set(),
  pinnedCapabilities: new Set(),
  ...over,
})

const ammo = (crates: number, over: Partial<ExpandOptions> = {}) =>
  expandRequirements(
    data,
    { kind: 'supplies', items: [{ item: '7.62mm', crates }] },
    opts(over),
  )

const run = (over: Partial<PlanRunInput>): PlanRunInput => ({
  graph,
  sites: [],
  destinationId: 'dest',
  start: null,
  requirements: ammo(1),
  faction: 'COLONIALS',
  transport: { name: 'truck', speed: SPEED, slots: 15 },
  drivenSpeed: null,
  ...over,
})

describe('road graph', () => {
  it('round-trips the binary format', () => {
    const raw = roads(linePoints, lineEdges)
    const buf = Buffer.alloc(16 + raw.xs.length * 8 + raw.edgesA.length * 9)
    buf.writeUInt32LE(ROADS_MAGIC, 0)
    buf.writeUInt32LE(1, 4) // version 1: no flags byte
    buf.writeUInt32LE(raw.xs.length, 8)
    buf.writeUInt32LE(raw.edgesA.length, 12)
    let o = 16
    raw.xs.forEach((x, i) => {
      buf.writeFloatLE(x, o)
      buf.writeFloatLE(raw.ys[i], o + 4)
      o += 8
    })
    raw.edgesA.forEach((a, i) => {
      buf.writeUInt32LE(a, o)
      buf.writeUInt32LE(raw.edgesB[i], o + 4)
      o += 8
    })
    raw.tiers.forEach((t) => buf.writeUInt8(t, o++))
    const parsed = parseRoads(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    )
    expect([...parsed.xs]).toEqual([...raw.xs])
    expect([...parsed.edgesB]).toEqual([...raw.edgesB])
    expect([...parsed.tiers]).toEqual([...raw.tiers])
    expect(() => parseRoads(new ArrayBuffer(16))).toThrow()
  })

  it('finds the shortest path and its length', () => {
    const paths = shortestPaths(graph, 0, { speed: SPEED })
    const path = pathTo(graph, paths, 10)
    expect(path?.vertices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(path?.metres).toBeCloseTo(1000 * METRES_PER_UNIT, 3)
    // Paved roads are 5% faster than the base speed.
    expect(paths.time[10]).toBeCloseTo(
      (1000 * METRES_PER_UNIT) / (10 * 1.05),
      3,
    )
  })

  it('routes around a blocked vertex, or reports no path', () => {
    const detour = shortestPaths(graph, 0, {
      speed: SPEED,
      blocked: (v) => v === 5,
    })
    expect(pathTo(graph, detour, 10)?.vertices).toEqual([
      0, 1, 2, 3, 4, 11, 12, 6, 7, 8, 9, 10,
    ])
    const cut = shortestPaths(graph, 0, {
      speed: SPEED,
      blocked: (v) => v === 5 || v === 11,
    })
    expect(pathTo(graph, cut, 10)).toBeNull()
  })

  it('prefers a faster road tier over a slightly shorter muddy one', () => {
    const g = buildGraph(
      roads(
        [
          [0, 0],
          [100, 0],
          [50, 20],
        ],
        [
          [0, 1, 1],
          [0, 2, 3],
          [2, 1, 3],
        ],
      ),
    )
    const path = pathTo(g, shortestPaths(g, 0, { speed: SPEED }), 1)
    expect(path?.vertices).toEqual([0, 2, 1])
  })

  it('snaps points to the nearest routable vertex within range', () => {
    expect(nearestVertex(graph, 510, 20, 120)).toBe(5)
    // With x=500 excluded, x=600 (90 away) beats x=400 (110 away).
    expect(nearestVertex(graph, 510, 20, 120, (v) => v !== 5)).toBe(6)
    expect(nearestVertex(graph, 5000, 5000, 120)).toBe(-1)
  })
})

describe('router', () => {
  it('combines road time with off-road connectors', () => {
    const router = new Router(graph)
    router.add('a', 0, 50)
    router.add('b', 1000, 0)
    const cost = router.cost('a', 'b')
    expect(cost.approximate).toBe(false)
    expect(cost.offRoadMetres).toBeCloseTo(50 * METRES_PER_UNIT, 3)
    expect(travelSeconds(cost, SPEED)).toBeCloseTo(
      (1000 * METRES_PER_UNIT) / (10 * 1.05) + (50 * METRES_PER_UNIT) / 2,
      2,
    )
    expect(router.path('a', 'b').points).toHaveLength(13)
  })

  it('falls back to a straight-line estimate where there is no road data', () => {
    const router = new Router(graph)
    router.add('a', 0, 0)
    router.add('far', 0, 5000)
    expect(router.cost('a', 'far').approximate).toBe(true)
    expect(router.path('a', 'far').points).toHaveLength(2)
    const none = new Router(null)
    none.add('a', 0, 0)
    none.add('b', 100, 0)
    expect(none.cost('a', 'b').approximate).toBe(true)
  })

  it('reports no route when the road is cut', () => {
    const router = new Router(graph, (v) => v === 5 || v === 11)
    router.add('a', 0, 0)
    router.add('b', 1000, 0)
    expect(travelSeconds(router.cost('a', 'b'), SPEED)).toBe(Infinity)
  })
})

describe('territory control', () => {
  const points = [
    { x: 0, y: 0, team: 'COLONIALS' as const },
    { x: 1000, y: 0, team: 'WARDENS' as const },
  ]
  const nearest = nearestControlPoints(graph, points)

  it('assigns each vertex to its nearest control point', () => {
    expect(nearest[1]).toBe(0)
    expect(nearest[9]).toBe(1)
  })

  it('blocks enemy ground only in safe mode, and always blocks marked points', () => {
    const safe = blockedMask(graph, nearest, points, 'COLONIALS', true, [])
    expect(safe[2]).toBe(0)
    expect(safe[8]).toBe(1)
    const open = blockedMask(graph, nearest, points, 'COLONIALS', false, [
      { x: 300, y: 0, radius: 30 },
    ])
    expect(open[8]).toBe(0)
    expect(open[3]).toBe(1)
    expect(open[4]).toBe(0)
  })
})

describe('run planning', () => {
  const baseSites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 200, 17),
    site('factory', 300, 34),
    site('dest', 1000, 56),
  ]

  it('orders a supplies run: gather, refine, produce, deliver', () => {
    const plan = planRun(run({ sites: baseSites, requirements: ammo(1) }))
    expect(plan.ok).toBe(true)
    expect(plan.complete).toBe(true)
    expect(plan.steps.map((s) => s.siteId)).toEqual([
      'field',
      'refinery',
      'factory',
      'dest',
    ])
    expect(plan.steps.map((s) => s.action)).toEqual([
      'gather',
      'produce',
      'produce',
      'deliver',
    ])
    expect(plan.legs).toHaveLength(3)
    expect(plan.totals.metres).toBeCloseTo(1000 * METRES_PER_UNIT, 0)
  })

  it('picks the refinery and factory that share a town over closer-to-drop ones', () => {
    const plan = planRun(
      run({
        sites: [
          site('field', 0, 20, 'NONE'),
          site('refinery-far', 900, 17),
          site('refinery-near', 100, 17),
          site('factory-near', 100, 34),
          site('dest', 200, 56),
        ],
      }),
    )
    expect(plan.steps.map((s) => s.siteId)).toEqual([
      'field',
      'refinery-near',
      'factory-near',
      'dest',
    ])
  })

  it('keeps the sites it is told to keep, even when others are quicker', () => {
    const sites = [
      site('field', 0, 20, 'NONE'),
      site('refinery-far', 900, 17),
      site('refinery-near', 100, 17),
      site('factory-near', 100, 34),
      site('dest', 200, 56),
    ]
    const first = planRun(run({ sites }))
    const refine = first.steps.find((s) => s.siteId === 'refinery-near')!
    expect(first.legs[0]).toMatchObject({ from: 'field', to: 'refinery-near' })
    const kept = planRun(
      run({ sites, keepSites: { [refine.taskId]: 'refinery-far' } }),
    )
    expect(kept.steps.map((s) => s.siteId)).toContain('refinery-far')
    expect(kept.steps.map((s) => s.siteId)).not.toContain('refinery-near')
  })

  it('never uses enemy production or enemy-held roads', () => {
    const points = [
      { x: 0, y: 0, team: 'COLONIALS' as const },
      { x: 500, y: 0, team: 'WARDENS' as const },
      { x: 1000, y: 0, team: 'COLONIALS' as const },
    ]
    const mask = blockedMask(
      graph,
      nearestControlPoints(graph, points),
      points,
      'COLONIALS',
      true,
      [],
    )
    const plan = planRun(
      run({
        blocked: (v) => mask[v] === 1,
        sites: [
          site('field', 0, 20, 'NONE'),
          site('refinery', 100, 17),
          site('factory-enemy', 150, 34, 'WARDENS'),
          site('factory', 200, 34),
          site('dest', 200, 56),
        ],
      }),
    )
    expect(plan.steps.map((s) => s.siteId)).toContain('factory')
    expect(plan.steps.map((s) => s.siteId)).not.toContain('factory-enemy')

    // The destination sits beyond enemy ground with no way round: it is cut off.
    const cut = planRun(
      run({
        blocked: (v) => mask[v] === 1 || v === 11 || v === 12,
        sites: [...baseSites],
      }),
    )
    expect(cut.complete).toBe(false)
    expect(cut.noLandRoute).toBe(true)
    expect(cut.missingKinds).toContain('unreachable-destination')
    expect(cut.missing.join(' ')).toContain('Nothing this run needs can reach')
  })

  it('starts from the given position and counts that first leg', () => {
    const without = planRun(run({ sites: baseSites }))
    const withStart = planRun(
      run({ sites: baseSites, start: { wx: 500, wy: 0 } }),
    )
    expect(withStart.legs).toHaveLength(4)
    expect(withStart.totals.travelSec).toBeGreaterThan(without.totals.travelSec)
  })

  it('drives legs several times when the cargo exceeds the transport', () => {
    // 3,200 salvage = 32 slots in a 15-slot truck = 3 loads from field to refinery.
    const plan = planRun(run({ sites: baseSites, requirements: ammo(20) }))
    const toRefinery = plan.legs[0]
    expect(toRefinery.loads).toBe(3)
    expect(plan.warnings.join(' ')).toContain('more than one')
    const single = planRun(run({ sites: baseSites, requirements: ammo(1) }))
    expect(single.legs.every((l) => l.loads === 1)).toBe(true)
  })

  it('reports active time as travel plus work plus waits', () => {
    const plan = planRun(run({ sites: baseSites, requirements: ammo(1) }))
    const t = plan.totals
    expect(t.activeSec).toBeCloseTo(t.travelSec + t.workSec + t.waitSec, 3)
    expect(t.elapsedSec).toBeCloseTo(t.activeSec, 3)
    expect(t.phases).toBe(1)
  })

  it('uses a stockpile when that is all the run needs', () => {
    const req = ammo(2, {
      pickups: [
        { item: '7.62mm', units: 400, siteId: 'depot', label: 'Depot' },
      ],
    })
    const plan = planRun(
      run({
        sites: [...baseSites, site('depot', 800, 33)],
        requirements: req,
      }),
    )
    expect(plan.steps.map((s) => s.action)).toEqual(['pickup', 'deliver'])
    expect(plan.steps[0].siteId).toBe('depot')
  })

  it('returns an incomplete plan when no site can do a task', () => {
    const plan = planRun(
      run({ sites: [site('field', 0, 20, 'NONE'), site('dest', 1000, 56)] }),
    )
    expect(plan.ok).toBe(true)
    expect(plan.complete).toBe(false)
    expect(plan.missing.join(' ')).toContain('No friendly Refinery')
    expect(plan.steps.some((s) => s.siteId === null)).toBe(true)
    expect(plan.steps.at(-1)?.action).toBe('deliver')
  })

  it('routes a variant through a pinned facility once one exists', () => {
    const SPATHA = '85K-a “Spatha”'
    const first = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: SPATHA },
      opts(),
    )
    const caps = [
      ...new Set(
        first.tasks.flatMap((t) =>
          t.site.type === 'pinned' && t.kind !== 'deliver'
            ? [t.site.capability]
            : [],
        ),
      ),
    ]
    const sites = [
      site('salvage', 0, 20, 'NONE'),
      site('components', 100, 21, 'NONE'),
      site('coal', 100, 61, 'NONE'),
      site('oil', 200, 62, 'NONE'),
      site('refinery', 300, 17),
      site('garage', 400, 12),
      site('dest', 1000, 56),
    ]
    const noFacility = planRun(
      run({
        sites,
        requirements: first,
        drivenSpeed: { road: 5, offRoad: 2 },
      }),
    )
    expect(noFacility.complete).toBe(false)
    expect(noFacility.missing.join(' ')).toContain('Tank Factory')

    const withFacility = planRun(
      run({
        sites: [...sites, site('my-facility', 600, null, 'COLONIALS', caps)],
        requirements: expandRequirements(
          data,
          { kind: 'vehicle', vehicle: SPATHA },
          opts({ pinnedCapabilities: new Set(caps) }),
        ),
        drivenSpeed: { road: 5, offRoad: 2 },
      }),
    )
    expect(withFacility.complete).toBe(true)
    const ids = withFacility.steps.map((s) => s.siteId)
    expect(ids).toContain('my-facility')
    expect(ids.indexOf('garage')).toBeLessThan(ids.lastIndexOf('my-facility'))
    expect(ids.at(-1)).toBe('dest')
  })

  it('interleaves: works elsewhere during a timer when that saves time', () => {
    // Salvage and components both go to the same refinery. Components take 40 s each to
    // refine, so dropping them first and gathering salvage meanwhile beats waiting.
    const req = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: '85K-b “Falchion”' },
      opts(),
    )
    const plan = planRun(
      run({
        requirements: req,
        sites: [
          site('components', 0, 21, 'NONE'),
          site('refinery', 100, 17),
          site('garage', 100, 12),
          site('dest', 200, 56),
        ],
      }),
    )
    expect(plan.complete).toBe(true)
    // One chain only, so there is nothing to do during the timer: no saving.
    expect(plan.totals.activeSec).toBeCloseTo(plan.sequentialActiveSec, 3)

    const mixed = planRun(
      run({
        requirements: expandRequirements(
          data,
          {
            kind: 'supplies',
            items: [
              { item: '7.62mm', crates: 1 },
              { item: 'Refined Materials', crates: 1 },
            ],
          },
          opts(),
        ),
        sites: [
          site('components', 0, 21, 'NONE'),
          site('salvage', 0, 20, 'NONE'),
          site('refinery', 100, 17),
          site('factory', 100, 34),
          site('dest', 200, 56),
        ],
      }),
    )
    expect(mixed.complete).toBe(true)
    expect(mixed.totals.activeSec).toBeLessThan(mixed.sequentialActiveSec)
    const actions = mixed.steps.map((s) => s.action)
    expect(actions).toContain('start')
    expect(actions.indexOf('start')).toBeLessThan(actions.indexOf('collect'))
  })

  it('splits the run into phases at a long timer and keeps the wait out of active time', () => {
    const plan = planRun(
      run({
        sites: [...baseSites, site('mpf', 300, 51)],
        requirements: ammo(5, { allowMpf: true }),
      }),
    )
    // The MPF timer is unknown (0 in data), so force a long one to exercise the split.
    const req = ammo(5, { allowMpf: true })
    const order = req.tasks.find((t) => t.item === '7.62mm')!
    order.durationSec = 3 * 3600
    const split = planRun(
      run({ sites: [...baseSites, site('mpf', 300, 51)], requirements: req }),
    )
    expect(plan.ok).toBe(true)
    expect(split.totals.phases).toBe(2)
    expect(split.totals.elapsedSec - split.totals.activeSec).toBeCloseTo(
      3 * 3600,
      0,
    )
    expect(split.steps.some((s) => s.phaseBreak)).toBe(true)
    expect(split.steps.at(-1)?.phase).toBe(2)
  })
})
