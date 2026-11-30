// Bridges: connected runs of road edges flagged EDGE_BRIDGE in the traced road graph, and
// the user's marks that one is destroyed. A destroyed bridge cuts only its own edges, so
// the road along the river bank under it stays open. Marks are kept as positions, not
// bridge indices, so they survive a regenerated roads.bin.

import { EDGE_BRIDGE } from './road-graph'
import type { BlockedPoint } from './control'
import type { RoadGraph } from './road-graph'

export interface Bridge {
  /** Index into BridgeIndex.bridges; not stable across roads.bin builds. */
  id: number
  /** Input edge indices (RoadGraph.adjEdge values). */
  edges: Array<number>
  /** World point on the bridge, used to store and match destroyed-bridge marks. */
  x: number
  y: number
  metres: number
  /** Deck segments in world units, for drawing and picking. */
  segments: Array<[[number, number], [number, number]]>
}

export interface BridgeIndex {
  bridges: Array<Bridge>
  /** Bridge id per input edge, -1 for plain road. */
  edgeBridge: Int32Array
}

/** How far (world units) a destroyed-bridge mark may be from a bridge and still match it. ~85 m. */
export const BRIDGE_MATCH_UNITS = 40

/** Groups touching bridge edges into bridges. */
export function findBridges(g: RoadGraph): BridgeIndex {
  const edgeCount = g.adj.length / 2
  const edgeBridge = new Int32Array(edgeCount).fill(-1)
  const parent = new Map<number, number>()
  const find = (v: number): number => {
    let r = v
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!
    while (v !== r) {
      const next = parent.get(v)!
      parent.set(v, r)
      v = next
    }
    return r
  }
  const flagged: Array<[number, number, number, number]> = [] // edge, a, b, metres
  for (let v = 0; v < g.vertexCount; v++) {
    for (let i = g.adjStart[v]; i < g.adjStart[v + 1]; i++) {
      const w = g.adj[i]
      if (!(g.adjFlags[i] & EDGE_BRIDGE) || w < v) continue
      flagged.push([g.adjEdge[i], v, w, g.adjLen[i]])
      parent.set(find(v), find(w))
    }
  }
  const byRoot = new Map<number, Bridge>()
  const bridges: Array<Bridge> = []
  for (const [e, a, b, metres] of flagged) {
    const root = find(a)
    let bridge = byRoot.get(root)
    if (!bridge) {
      bridge = {
        id: bridges.length,
        edges: [],
        x: 0,
        y: 0,
        metres: 0,
        segments: [],
      }
      byRoot.set(root, bridge)
      bridges.push(bridge)
    }
    bridge.edges.push(e)
    bridge.metres += metres
    bridge.segments.push([
      [g.xs[a], g.ys[a]],
      [g.xs[b], g.ys[b]],
    ])
    edgeBridge[e] = bridge.id
  }
  for (const bridge of bridges) {
    // The middle of the deck: the segment midpoint nearest the length-weighted centre.
    let cx = 0
    let cy = 0
    let total = 0
    for (const [[ax, ay], [bx, by]] of bridge.segments) {
      const len = Math.hypot(bx - ax, by - ay)
      cx += ((ax + bx) / 2) * len
      cy += ((ay + by) / 2) * len
      total += len
    }
    if (total > 0) {
      cx /= total
      cy /= total
    } else {
      ;[[cx, cy]] = bridge.segments[0]
    }
    const [px, py] = closestOnBridge(bridge, cx, cy)
    bridge.x = px
    bridge.y = py
  }
  return { bridges, edgeBridge }
}

function closestOnSegment(
  [[ax, ay], [bx, by]]: [[number, number], [number, number]],
  x: number,
  y: number,
): [number, number] {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2))
  return [ax + dx * t, ay + dy * t]
}

function closestOnBridge(b: Bridge, x: number, y: number): [number, number] {
  let best: [number, number] = [b.x, b.y]
  let bestD = Infinity
  for (const s of b.segments) {
    const p = closestOnSegment(s, x, y)
    const d = (p[0] - x) ** 2 + (p[1] - y) ** 2
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

/** Distance in world units from a point to a bridge deck. */
export function distanceToBridge(b: Bridge, x: number, y: number): number {
  const [px, py] = closestOnBridge(b, x, y)
  return Math.hypot(px - x, py - y)
}

/** The bridge closest to a point within `maxUnits`, or null. */
export function nearestBridge(
  index: BridgeIndex,
  x: number,
  y: number,
  maxUnits = BRIDGE_MATCH_UNITS,
): Bridge | null {
  let best: Bridge | null = null
  let bestD = maxUnits
  for (const b of index.bridges) {
    // Cheap reject before measuring every segment.
    if (
      Math.abs(b.x - x) > bestD + b.metres ||
      Math.abs(b.y - y) > bestD + b.metres
    )
      continue
    const d = distanceToBridge(b, x, y)
    if (d <= bestD) {
      bestD = d
      best = b
    }
  }
  return best
}

export interface MapLabel {
  text: string
  x: number
  y: number
}

/**
 * A bridge's display name. The nearest map label (its locality) names the bridge itself
 * when it says "Bridge" or "Crossing"; otherwise the bridge is named after it.
 */
export function bridgeName(
  b: { x: number; y: number },
  labels: ReadonlyArray<MapLabel>,
): string {
  let best: MapLabel | null = null
  let bestD = Infinity
  for (const l of labels) {
    const d = (l.x - b.x) ** 2 + (l.y - b.y) ** 2
    if (d < bestD) {
      bestD = d
      best = l
    }
  }
  if (!best) return 'Bridge'
  return /bridge|crossing/i.test(best.text)
    ? best.text
    : `Bridge near ${best.text}`
}

export interface ResolvedBlocks {
  /** Circles that cut roads and water: plain blocked points plus unmatched bridge marks. */
  points: Array<BlockedPoint>
  /** Per input edge: 1 when it belongs to a destroyed bridge. Null when none is. */
  edgeMask: Uint8Array | null
  /** Bridges marked destroyed. */
  destroyed: Array<Bridge>
  /** Destroyed-bridge marks with no bridge near them any more ("bridge not found"). */
  unmatched: Array<BlockedPoint>
}

/**
 * Splits the user's marks into circles and destroyed bridges. A destroyed-bridge mark
 * with no bridge within BRIDGE_MATCH_UNITS (say after the road graph was rebuilt) falls
 * back to a circle at that spot, so the crossing stays cut.
 */
export function resolveBlocks(
  index: BridgeIndex | null,
  marks: ReadonlyArray<BlockedPoint>,
): ResolvedBlocks {
  const points: Array<BlockedPoint> = []
  const destroyed: Array<Bridge> = []
  const unmatched: Array<BlockedPoint> = []
  let edgeMask: Uint8Array | null = null
  for (const m of marks) {
    if (m.kind !== 'destroyed-bridge') {
      points.push(m)
      continue
    }
    const b = index ? nearestBridge(index, m.x, m.y) : null
    if (!b) {
      unmatched.push(m)
      points.push(m)
      continue
    }
    edgeMask ??= new Uint8Array(index!.edgeBridge.length)
    for (const e of b.edges) edgeMask[e] = 1
    if (!destroyed.includes(b)) destroyed.push(b)
  }
  return { points, edgeMask, destroyed, unmatched }
}

/** Bridges crossed by a path of road-graph vertices, in order, without repeats. */
export function bridgesOnPath(
  g: RoadGraph,
  index: BridgeIndex,
  vertices: ReadonlyArray<number>,
): Array<Bridge> {
  const out: Array<Bridge> = []
  for (let k = 1; k < vertices.length; k++) {
    const u = vertices[k - 1]
    const v = vertices[k]
    for (let i = g.adjStart[u]; i < g.adjStart[u + 1]; i++) {
      if (g.adj[i] !== v) continue
      const id = index.edgeBridge[g.adjEdge[i]]
      if (id !== -1 && out.at(-1)?.id !== id) out.push(index.bridges[id])
      break
    }
  }
  return out
}
