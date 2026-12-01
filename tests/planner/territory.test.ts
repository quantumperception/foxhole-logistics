// Where a run may gather (never on enemy-held ground) and how the planner copes with
// sites it cannot reach: closed-in fields, cut-off refineries and stray road fragments.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { groundOwner } from '#/shared/planner/control'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { planRun } from '#/shared/planner/plan-run'
import { expandRequirements } from '#/shared/planner/requirements'
import { buildGraph } from '#/shared/planner/road-graph'
import { Router, travelSeconds } from '#/shared/planner/router'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanRunInput, PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { RawRoads } from '#/shared/planner/road-graph'
import type { TeamId } from '#/shared/warapi-types'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

/** Roads from chains of points; each chain is joined end to end. */
function roads(chains: Array<Array<[number, number]>>): RawRoads {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const a: Array<number> = []
  const b: Array<number> = []
  for (const chain of chains) {
    const base = xs.length
    chain.forEach(([x, y], i) => {
      xs.push(x)
      ys.push(y)
      if (i > 0) {
        a.push(base + i - 1)
        b.push(base + i)
      }
    })
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(a),
    edgesB: Uint32Array.from(b),
    tiers: new Uint8Array(a.length).fill(3),
  }
}

/** Points every 100 units along y from x0 to x1. */
const line = (x0: number, x1: number, y = 0): Array<[number, number]> =>
  Array.from({ length: (x1 - x0) / 100 + 1 }, (_, i) => [x0 + i * 100, y])

const site = (
  id: string,
  wx: number,
  iconType: number | null,
  team: TeamId = 'COLONIALS',
  wy = 0,
): PlanSite => ({ id, label: id, wx, wy, iconType, team, capabilities: [] })

const SPEED = { road: 10, offRoad: 2 }

describe('ground owner', () => {
  it('is the team of the nearest control point, or NONE without any', () => {
    const points = [
      { x: 0, y: 0, team: 'COLONIALS' as const },
      { x: 1000, y: 0, team: 'WARDENS' as const },
    ]
    expect(groundOwner(points, 300, 0)).toBe('COLONIALS')
    expect(groundOwner(points, 700, 0)).toBe('WARDENS')
    expect(groundOwner([], 700, 0)).toBe('NONE')
  })
})

describe('gathering on enemy-held ground', () => {
  // Our base at 1000, an enemy town at 1600. The enemy-side field is the closer one to
  // the drop; ours is further back.
  const graph = buildGraph(roads([line(0, 2000)]))
  const sites = (enemyTown: TeamId = 'WARDENS') => [
    site('dest', 1000, 56),
    site('enemy-town', 1600, 56, enemyTown),
    site('field-front', 1500, 20, 'NONE'),
    site('field-back', 200, 20, 'NONE'),
    site('refinery', 900, 17),
    site('factory', 950, 34),
  ]
  const request = (
    over: Partial<PlanRequest['options']> = {},
    list: Array<PlanSite> = sites(),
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
      compare: 'off',
      locked: [],
      ...over,
    },
    sites: list,
    blockedPoints: [],
    pickups: [],
    onHand: [],
    agingStockpiles: [],
  })
  const plan = (req: PlanRequest) =>
    planRequest(data, createPlannerCache(graph, null, null), req)
  const gatheredAt = (req: PlanRequest) =>
    plan(req)
      .steps.filter((s) => s.action === 'gather')
      .map((s) => s.siteId)

  it('never gathers on enemy ground, with safe mode on or off', () => {
    expect(gatheredAt(request())).toEqual(['field-back'])
    expect(gatheredAt(request({ safeRoutesOnly: false }))).toEqual([
      'field-back',
    ])
  })

  it('still gathers on neutral ground', () => {
    expect(gatheredAt(request({}, sites('NONE')))).toEqual(['field-front'])
  })

  it('says so when every field is on enemy ground', () => {
    const p = plan(
      request(
        { safeRoutesOnly: false },
        sites().filter((s) => s.id !== 'field-back'),
      ),
    )
    expect(p.complete).toBe(false)
    expect(p.missingKinds).toContain('enemy-ground')
    expect(p.missing.join(' ')).toContain('enemy-held ground')
    const step = p.steps.find((s) => s.action === 'gather')!
    expect(step.detail).toContain('enemy-held ground')
  })
})

describe('reaching sites', () => {
  it('gives no route, not a straight line, to a point whose roads are all closed', () => {
    const graph = buildGraph(roads([line(0, 1000)]))
    const router = new Router(graph, (v) => v <= 2)
    router.add('closed', 0, 0)
    router.add('b', 1000, 0)
    const cost = router.cost('closed', 'b')
    expect(cost.approximate).toBe(false)
    expect(travelSeconds(cost, SPEED)).toBe(Infinity)
    // A point far from any road still gets an estimate.
    router.add('wild', 0, 5000)
    expect(router.cost('wild', 'b').approximate).toBe(true)
  })

  it('snaps the destination to the main network rather than a road fragment', () => {
    // A short fragment sits closer to the drop than the main road does.
    const graph = buildGraph(
      roads([
        line(0, 1000),
        [
          [950, 40],
          [1000, 40],
        ],
      ]),
    )
    const sites = [
      site('field', 0, 20, 'NONE'),
      site('refinery', 200, 17),
      site('factory', 300, 34),
      site('dest', 1000, 56, 'COLONIALS', 60),
    ]
    const p = planRun(input(graph, sites))
    expect(p.complete).toBe(true)
  })

  it('looks past the nearest sites when they are cut off', () => {
    // The closest refinery sits on a road that joins nothing else.
    const graph = buildGraph(
      roads([
        line(0, 1000),
        [
          [900, 500],
          [1000, 500],
        ],
      ]),
    )
    const sites = [
      site('field', 0, 20, 'NONE'),
      site('refinery-cut', 950, 17, 'COLONIALS', 500),
      site('refinery-far', 100, 17),
      site('factory', 300, 34),
      site('dest', 1000, 56),
    ]
    const p = planRun({ ...input(graph, sites), candidatesPerTask: 1 })
    expect(p.complete).toBe(true)
    expect(p.steps.map((s) => s.siteId)).toContain('refinery-far')
    expect(p.steps.map((s) => s.siteId)).not.toContain('refinery-cut')
  })

  it('blames the destination once when it is cut off from everything', () => {
    // The drop is on its own stretch of road, far from the rest of the map.
    const graph = buildGraph(roads([line(0, 1000), line(3000, 3200)]))
    const sites = [
      site('field', 0, 20, 'NONE'),
      site('refinery', 200, 17),
      site('factory', 300, 34),
      site('dest', 3100, 56),
    ]
    const p = planRun(input(graph, sites))
    expect(p.complete).toBe(false)
    expect(p.missingKinds).toEqual(['unreachable-destination'])
    expect(p.missing).toHaveLength(1)
    expect(p.missing[0]).toContain('Nothing this run needs can reach dest')
  })

  it('names the facility when the destination is connected but the facility is not', () => {
    const graph = buildGraph(roads([line(0, 1000), line(3000, 3200)]))
    const sites = [
      site('field', 0, 20, 'NONE'),
      site('refinery', 3100, 17),
      site('factory', 300, 34),
      site('depot', 0, 33),
      site('dest', 1000, 56),
    ]
    const p = planRun(input(graph, sites))
    expect(p.complete).toBe(false)
    expect(p.missingKinds).toEqual(['no-route'])
    expect(p.missing.join(' ')).toContain('No friendly Refinery can reach dest')
  })
})

function input(
  graph: ReturnType<typeof buildGraph>,
  sites: Array<PlanSite>,
): PlanRunInput {
  return {
    graph,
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
    transport: { name: 'truck', speed: SPEED, slots: 15 },
    drivenSpeed: null,
  }
}
