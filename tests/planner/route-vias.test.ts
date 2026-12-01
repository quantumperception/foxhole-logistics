import { describe, expect, it } from 'vitest'
import { buildGraph } from '#/shared/planner/road-graph'
import { Router } from '#/shared/planner/router'
import { viaInsertIndex } from '#/client/map/route-drag'

/**
 * Two roads from A to D: the short one along y = 0 and a detour along y = 60.
 *
 *   A(0,0) - B(100,0) - D(200,0)
 *   A - E(0,60) - F(100,60) - G(200,60) - D
 */
function twoRoads() {
  const pts: Array<[number, number]> = [
    [0, 0], // 0 A
    [100, 0], // 1 B
    [200, 0], // 2 D
    [0, 60], // 3 E
    [100, 60], // 4 F
    [200, 60], // 5 G
  ]
  const edges: Array<[number, number]> = [
    [0, 1],
    [1, 2],
    [0, 3],
    [3, 4],
    [4, 5],
    [5, 2],
  ]
  return buildGraph({
    xs: Float32Array.from(pts.map((p) => p[0])),
    ys: Float32Array.from(pts.map((p) => p[1])),
    edgesA: Uint32Array.from(edges.map((e) => e[0])),
    edgesB: Uint32Array.from(edges.map((e) => e[1])),
    tiers: new Uint8Array(edges.length).fill(2),
  })
}

function router() {
  const r = new Router(twoRoads())
  r.add('a', 0, 0)
  r.add('d', 200, 0)
  return r
}

const speed = { road: 10, offRoad: 2 }

describe('via points', () => {
  it('sends a leg through the dragged point and costs the detour', () => {
    const r = router()
    const direct = r.cost('a', 'd').roadCost
    const directMetres = r.path('a', 'd').metres
    r.setVias([{ from: 'a', to: 'd', points: [[104, 63]] }])
    const path = r.path('a', 'd')
    expect(path.points).toContainEqual([100, 60])
    expect(path.points).not.toContainEqual([100, 0])
    // A then E, F, G, D: 60 + 200 + 60 against 200 along the short road.
    expect(path.metres / directMetres).toBeCloseTo(320 / 200, 5)
    expect(r.cost('a', 'd').roadCost).toBeGreaterThan(direct)
    // The via sits on the road it snapped to, so no spur leaves the road to the cursor.
    expect(r.viaPoints('a', 'd')).toEqual([[100, 60]])
    expect(r.journeyPath('a', 'd', speed).points).toEqual(path.points)
  })

  it('leaves the way back and other legs alone', () => {
    const r = router()
    r.setVias([{ from: 'a', to: 'd', points: [[100, 60]] }])
    expect(r.path('d', 'a').points).toContainEqual([100, 0])
    expect(r.viaPoints('d', 'a')).toEqual([])
  })

  it('forgets vias that are replaced', () => {
    const r = router()
    const direct = r.cost('a', 'd').roadCost
    r.setVias([{ from: 'a', to: 'd', points: [[100, 60]] }])
    expect(r.cost('a', 'd').roadCost).toBeGreaterThan(direct)
    r.setVias([])
    expect(r.cost('a', 'd').roadCost).toBe(direct)
    expect(r.path('a', 'd').points).toContainEqual([100, 0])
  })
})

describe('viaInsertIndex', () => {
  const path: Array<[number, number]> = [
    [0, 0],
    [0, 60],
    [100, 60],
    [200, 60],
    [200, 0],
  ]

  it('puts a new via in the stretch that was grabbed', () => {
    const vias: Array<[number, number]> = [[100, 60]]
    expect(viaInsertIndex(path, vias, [0, 30])).toBe(0)
    expect(viaInsertIndex(path, vias, [50, 60])).toBe(0)
    expect(viaInsertIndex(path, vias, [150, 60])).toBe(1)
    expect(viaInsertIndex(path, vias, [200, 30])).toBe(1)
  })

  it('appends when there are no vias yet', () => {
    expect(viaInsertIndex(path, [], [150, 60])).toBe(0)
  })
})
