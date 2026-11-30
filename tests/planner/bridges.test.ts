import { describe, expect, it } from 'vitest'
import {
  bridgeName,
  findBridges,
  nearestBridge,
  resolveBlocks,
} from '#/shared/planner/bridges'
import { blockedPointMask } from '#/shared/planner/control'
import { EDGE_BRIDGE, buildGraph } from '#/shared/planner/road-graph'
import { Router } from '#/shared/planner/router'
import type { BlockedPoint } from '#/shared/planner/control'

/**
 * Two ways across a river between A and D: the direct road over a bridge at y = 0, and
 * a detour whose bank road passes 20 units from that bridge and crosses at y = 60:
 *
 *   A(0,0) - B(100,0) =bridge= C(130,0) - D(230,0)
 *   A - E(100,20) - G(100,60) =bridge= H(130,60) - F(130,20) - D
 */
function crossing() {
  const pts: Array<[number, number]> = [
    [0, 0], // 0 A
    [100, 0], // 1 B
    [130, 0], // 2 C
    [230, 0], // 3 D
    [100, 20], // 4 E
    [100, 60], // 5 G
    [130, 60], // 6 H
    [130, 20], // 7 F
  ]
  const edges: Array<[number, number, number]> = [
    [0, 1, 0],
    [1, 2, EDGE_BRIDGE],
    [2, 3, 0],
    [0, 4, 0],
    [4, 5, 0],
    [5, 6, EDGE_BRIDGE],
    [6, 7, 0],
    [7, 3, 0],
  ]
  const graph = buildGraph({
    xs: Float32Array.from(pts.map((p) => p[0])),
    ys: Float32Array.from(pts.map((p) => p[1])),
    edgesA: Uint32Array.from(edges.map((e) => e[0])),
    edgesB: Uint32Array.from(edges.map((e) => e[1])),
    tiers: new Uint8Array(edges.length).fill(2),
    flags: Uint8Array.from(edges.map((e) => e[2])),
  })
  return { graph, index: findBridges(graph) }
}

function routeWith(marks: Array<BlockedPoint>) {
  const { graph, index } = crossing()
  const blocks = resolveBlocks(index, marks)
  const mask = blockedPointMask(graph, blocks.points)
  const router = new Router(graph, (v) => mask[v] === 1, null, {
    blockedEdge: blocks.edgeMask,
    bridges: index,
  })
  router.add('from', 0, 0)
  router.add('to', 230, 0)
  return { router, blocks, index }
}

describe('bridges', () => {
  it('groups flagged edges into bridges with a point on each deck', () => {
    const { index } = crossing()
    expect(index.bridges).toHaveLength(2)
    const [main] = index.bridges
    expect(main.y).toBe(0)
    expect(main.x).toBeGreaterThanOrEqual(100)
    expect(main.x).toBeLessThanOrEqual(130)
    expect(nearestBridge(index, 115, 5)?.id).toBe(main.id)
    expect(nearestBridge(index, 300, 300)).toBeNull()
  })

  it('lists the bridges a road path crosses', () => {
    const { router } = routeWith([])
    const path = router.path('from', 'to')
    expect(path.bridges.map((b) => b.y)).toEqual([0])
  })

  it('cuts only a destroyed bridge, not the road beside it', () => {
    const open = routeWith([]).router.cost('from', 'to').roadCost
    const { router, blocks } = routeWith([
      { x: 115, y: 2, radius: 30, kind: 'destroyed-bridge' },
    ])
    expect(blocks.destroyed).toHaveLength(1)
    const cost = router.cost('from', 'to').roadCost
    expect(Number.isFinite(cost)).toBe(true)
    expect(cost).toBeGreaterThan(open)
    // The detour crosses the other bridge.
    expect(router.path('from', 'to').bridges.map((b) => b.y)).toEqual([60])
    // A plain blocked point of the same size also cuts the bank road 20 units away.
    const circle = routeWith([{ x: 115, y: 2, radius: 30 }]).router
    expect(circle.cost('from', 'to').roadCost).toBe(Infinity)
  })

  it('falls back to a circle when no bridge matches a mark', () => {
    const { blocks } = routeWith([
      { x: 500, y: 500, radius: 30, kind: 'destroyed-bridge' },
    ])
    expect(blocks.unmatched).toHaveLength(1)
    expect(blocks.points).toHaveLength(1)
    expect(blocks.edgeMask).toBeNull()
  })

  it('names a bridge after its label or locality', () => {
    const labels = [
      { text: 'Ocelot Bridge', x: 10, y: 10 },
      { text: 'Fort Ember', x: 500, y: 500 },
    ]
    expect(bridgeName({ x: 0, y: 0 }, labels)).toBe('Ocelot Bridge')
    expect(bridgeName({ x: 490, y: 490 }, labels)).toBe(
      'Bridge near Fort Ember',
    )
    expect(bridgeName({ x: 0, y: 0 }, [])).toBe('Bridge')
  })
})
