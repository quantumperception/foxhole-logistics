// Who holds the ground a road runs through. A road vertex belongs to whoever owns the
// nearest town base, relic base or keep. Positions never change during a war, so the
// nearest control point per vertex is computed once and only ownership is re-read.

import type { TeamId } from '../warapi-types'
import type { RoadGraph } from './road-graph'

export interface ControlPoint {
  x: number
  y: number
  team: TeamId
}

/** Index of the nearest control point for every vertex (-1 when there are none). */
export function nearestControlPoints(
  g: RoadGraph,
  points: ReadonlyArray<{ x: number; y: number }>,
): Int32Array {
  const out = new Int32Array(g.vertexCount).fill(-1)
  if (points.length === 0) return out
  // Bucket control points so each vertex only checks nearby ones.
  const CELL = 256
  const key = (cx: number, cy: number) => (cx + 4096) * 8192 + (cy + 4096)
  const buckets = new Map<number, Array<number>>()
  points.forEach((p, i) => {
    const k = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL))
    const list = buckets.get(k)
    if (list) list.push(i)
    else buckets.set(k, [i])
  })
  for (let v = 0; v < g.vertexCount; v++) {
    const x = g.xs[v]
    const y = g.ys[v]
    const cx = Math.floor(x / CELL)
    const cy = Math.floor(y / CELL)
    let best = -1
    let bestD = Infinity
    for (let ring = 0; ring < 64; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue
          const list = buckets.get(key(cx + dx, cy + dy))
          if (!list) continue
          for (const i of list) {
            const d = (points[i].x - x) ** 2 + (points[i].y - y) ** 2
            if (d < bestD) {
              bestD = d
              best = i
            }
          }
        }
      }
      // Anything in a further ring is at least ring * CELL away.
      if (best !== -1 && ring * CELL > Math.sqrt(bestD)) break
    }
    out[v] = best
  }
  return out
}

/**
 * Who holds the ground at a point: the team of the nearest control point, the same rule
 * roads use. 'NONE' when there are no control points or the nearest one is unclaimed.
 */
export function groundOwner(
  points: ReadonlyArray<ControlPoint>,
  x: number,
  y: number,
): TeamId {
  let team: TeamId = 'NONE'
  let bestD = Infinity
  for (const p of points) {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2
    if (d < bestD) {
      bestD = d
      team = p.team
    }
  }
  return team
}

export interface BlockedPoint {
  x: number
  y: number
  /** Radius in world units. */
  radius: number
  /**
   * 'destroyed-bridge' marks the bridge nearest the point as down: only its edges are cut
   * (see bridges.ts). Absent or 'point' is a circle that cuts roads and water.
   */
  kind?: 'point' | 'destroyed-bridge'
}

/** ESTIMATE: water this close to an enemy town base, relic base or keep is in gun range. ~650 m. */
export const ENEMY_COAST_UNITS = 300

/**
 * Sea vertices near enemy-held coast: the nearest control point is the enemy's and it is
 * within `coastUnits`. Open sea far from any base stays clear whoever is nearest.
 */
export function seaDangerMask(
  g: RoadGraph,
  nearest: Int32Array,
  points: ReadonlyArray<ControlPoint>,
  faction: Exclude<TeamId, 'NONE'>,
  coastUnits = ENEMY_COAST_UNITS,
): Uint8Array {
  const enemy: TeamId = faction === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
  const mask = new Uint8Array(g.vertexCount)
  const r2 = coastUnits * coastUnits
  for (let v = 0; v < g.vertexCount; v++) {
    const cp = nearest[v]
    if (cp === -1 || points[cp].team !== enemy) continue
    if ((points[cp].x - g.xs[v]) ** 2 + (points[cp].y - g.ys[v]) ** 2 <= r2) {
      mask[v] = 1
    }
  }
  return mask
}

/** Vertices inside any of the user's blocked points. */
export function blockedPointMask(
  g: RoadGraph,
  blockedPoints: ReadonlyArray<BlockedPoint>,
): Uint8Array {
  const mask = new Uint8Array(g.vertexCount)
  for (const b of blockedPoints) {
    const r2 = b.radius * b.radius
    for (let v = 0; v < g.vertexCount; v++) {
      if ((g.xs[v] - b.x) ** 2 + (g.ys[v] - b.y) ** 2 <= r2) mask[v] = 1
    }
  }
  return mask
}

/**
 * Mask of vertices a run may not enter: ground held by the enemy (when `safeOnly`) and
 * anything inside a user's blocked point. Neutral ground stays open.
 */
export function blockedMask(
  g: RoadGraph,
  nearest: Int32Array,
  points: ReadonlyArray<ControlPoint>,
  faction: Exclude<TeamId, 'NONE'>,
  safeOnly: boolean,
  blockedPoints: ReadonlyArray<BlockedPoint>,
): Uint8Array {
  const enemy: TeamId = faction === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
  const mask = blockedPointMask(g, blockedPoints)
  if (safeOnly) {
    for (let v = 0; v < g.vertexCount; v++) {
      const cp = nearest[v]
      if (cp !== -1 && points[cp].team === enemy) mask[v] = 1
    }
  }
  return mask
}
