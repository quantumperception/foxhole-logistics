// Straightens sea paths. The sea graph is a grid, so Dijkstra's best path zig-zags in
// 45-degree steps and overstates the distance a ship actually sails. A ship can sail any
// straight line that stays on navigable cells, so the path is string-pulled over them.

import type { RoadGraph } from './road-graph'

export interface SeaCells {
  cell: number
  /** World coordinates of the corner of cell (0, 0). */
  ox: number
  oy: number
  navigable: Set<number>
}

const key = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

/** Every sea vertex sits at a cell centre; index the cells that have one. */
export function seaCells(g: RoadGraph, cell: number): SeaCells {
  const navigable = new Set<number>()
  const ox = g.vertexCount > 0 ? g.xs[0] - cell / 2 : 0
  const oy = g.vertexCount > 0 ? g.ys[0] - cell / 2 : 0
  for (let v = 0; v < g.vertexCount; v++) {
    navigable.add(
      key(Math.floor((g.xs[v] - ox) / cell), Math.floor((g.ys[v] - oy) / cell)),
    )
  }
  return { cell, ox, oy, navigable }
}

function isNavigable(c: SeaCells, x: number, y: number): boolean {
  return c.navigable.has(
    key(Math.floor((x - c.ox) / c.cell), Math.floor((y - c.oy) / c.cell)),
  )
}

/** Whether a ship can sail straight from a to b without touching a land cell. */
export function lineOfSight(
  c: SeaCells,
  a: readonly [number, number],
  b: readonly [number, number],
): boolean {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  // Sampling every quarter cell cannot step over a whole cell.
  const steps = Math.max(1, Math.ceil(length / (c.cell / 4)))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    if (!isNavigable(c, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) {
      return false
    }
  }
  return true
}

/** World units of open water a straight line from a to b crosses. */
export function waterAlong(
  c: SeaCells,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const steps = Math.max(1, Math.ceil(length / (c.cell / 4)))
  let wet = 0
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    if (isNavigable(c, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) {
      wet++
    }
  }
  return (wet / steps) * length
}

/**
 * String-pulling: from each kept point, jump to a far later point still in sight. The jump
 * is found by galloping then bisecting, so a long open crossing costs a handful of sight
 * checks rather than one per vertex. Every segment kept is checked, so the result never
 * crosses land; it may keep a vertex a slower exhaustive search would have dropped.
 */
export function smoothPath(
  points: ReadonlyArray<[number, number]>,
  c: SeaCells,
): Array<[number, number]> {
  if (points.length <= 2) return [...points]
  const last = points.length - 1
  const out: Array<[number, number]> = [points[0]]
  let i = 0
  while (i < last) {
    const sees = (j: number) => lineOfSight(c, points[i], points[j])
    let ok = i + 1
    let step = 1
    let bad = -1
    while (ok < last) {
      const probe = Math.min(last, ok + step)
      if (sees(probe)) {
        ok = probe
        step *= 2
      } else {
        bad = probe
        break
      }
    }
    if (bad !== -1) {
      while (bad - ok > 1) {
        const mid = (ok + bad) >> 1
        if (sees(mid)) ok = mid
        else bad = mid
      }
    }
    out.push(points[ok])
    i = ok
  }
  return out
}

export function polylineLength(
  points: ReadonlyArray<[number, number]>,
): number {
  let units = 0
  for (let i = 1; i < points.length; i++) {
    units += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
    )
  }
  return units
}
