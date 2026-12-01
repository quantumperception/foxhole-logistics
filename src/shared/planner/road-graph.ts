// Road graph and shortest-path routing. Coordinates are world units (see hex-layout.ts).
// The graph format is ours, so the road source can be replaced without touching callers.

import { METRES_PER_UNIT } from '../hex-layout'

export const ROADS_MAGIC = 0x44525846 // 'FXRD' little endian
/** v2 adds one flags byte per edge after the tiers; v1 files are still read. */
export const ROADS_VERSION = 2

/** Edge flag: the edge is (part of) a bridge. */
export const EDGE_BRIDGE = 1
/**
 * Edge flag: a drive across a paved town square to a road that ends at it. The art draws
 * no street there, so the map does not draw the edge; the planner uses it.
 */
export const EDGE_SQUARE = 2

export interface RoadGraph {
  vertexCount: number
  xs: Float32Array
  ys: Float32Array
  /** CSR adjacency: neighbours of v are adj[adjStart[v] .. adjStart[v + 1]). */
  adjStart: Uint32Array
  adj: Uint32Array
  /** Edge length in metres, parallel to adj. */
  adjLen: Float32Array
  /** Road tier 1..3, parallel to adj. */
  adjTier: Uint8Array
  /** Edge flags (EDGE_BRIDGE, ...), parallel to adj. */
  adjFlags: Uint8Array
  /** Input edge index (into RawRoads.edgesA) of each adj entry. */
  adjEdge: Uint32Array
  /** Spatial hash for nearest-vertex lookups. */
  cellSize: number
  cells: Map<number, Array<number>>
}

export interface RawRoads {
  xs: Float32Array
  ys: Float32Array
  edgesA: Uint32Array
  edgesB: Uint32Array
  tiers: Uint8Array
  /** Edge flags (EDGE_BRIDGE, ...), parallel to edgesA; absent means none. */
  flags?: Uint8Array
  /** Edge lengths in metres, parallel to edgesA; absent means straight-line length. */
  lengths?: Float32Array
}

export function parseRoads(buffer: ArrayBuffer): RawRoads {
  const view = new DataView(buffer)
  if (view.getUint32(0, true) !== ROADS_MAGIC) {
    throw new Error('not a road graph file')
  }
  const version = view.getUint32(4, true)
  if (version !== 1 && version !== 2) {
    throw new Error('unsupported road graph version')
  }
  const nv = view.getUint32(8, true)
  const ne = view.getUint32(12, true)
  const xs = new Float32Array(nv)
  const ys = new Float32Array(nv)
  let o = 16
  for (let i = 0; i < nv; i++, o += 8) {
    xs[i] = view.getFloat32(o, true)
    ys[i] = view.getFloat32(o + 4, true)
  }
  const edgesA = new Uint32Array(ne)
  const edgesB = new Uint32Array(ne)
  for (let i = 0; i < ne; i++, o += 8) {
    edgesA[i] = view.getUint32(o, true)
    edgesB[i] = view.getUint32(o + 4, true)
  }
  const tiers = new Uint8Array(buffer.slice(o, o + ne))
  o += ne
  const flags =
    version >= 2 ? new Uint8Array(buffer.slice(o, o + ne)) : new Uint8Array(ne)
  return { xs, ys, edgesA, edgesB, tiers, flags }
}

const CELL = 64
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

export function buildGraph(raw: RawRoads): RoadGraph {
  const nv = raw.xs.length
  const ne = raw.edgesA.length
  const degree = new Uint32Array(nv + 1)
  for (let i = 0; i < ne; i++) {
    degree[raw.edgesA[i] + 1]++
    degree[raw.edgesB[i] + 1]++
  }
  const adjStart = new Uint32Array(nv + 1)
  for (let v = 0; v < nv; v++) adjStart[v + 1] = adjStart[v] + degree[v + 1]
  const fill = adjStart.slice(0, nv)
  const adj = new Uint32Array(ne * 2)
  const adjLen = new Float32Array(ne * 2)
  const adjTier = new Uint8Array(ne * 2)
  const adjFlags = new Uint8Array(ne * 2)
  const adjEdge = new Uint32Array(ne * 2)
  for (let i = 0; i < ne; i++) {
    const a = raw.edgesA[i]
    const b = raw.edgesB[i]
    const len =
      raw.lengths?.[i] ??
      Math.hypot(raw.xs[a] - raw.xs[b], raw.ys[a] - raw.ys[b]) * METRES_PER_UNIT
    const flags = raw.flags?.[i] ?? 0
    const ia = fill[a]++
    adj[ia] = b
    adjLen[ia] = len
    adjTier[ia] = raw.tiers[i]
    adjFlags[ia] = flags
    adjEdge[ia] = i
    const ib = fill[b]++
    adj[ib] = a
    adjLen[ib] = len
    adjTier[ib] = raw.tiers[i]
    adjFlags[ib] = flags
    adjEdge[ib] = i
  }
  const cells = new Map<number, Array<number>>()
  for (let v = 0; v < nv; v++) {
    // Isolated vertices are useless for routing; keep them out of the lookup.
    if (adjStart[v + 1] === adjStart[v]) continue
    const key = cellKey(
      Math.floor(raw.xs[v] / CELL),
      Math.floor(raw.ys[v] / CELL),
    )
    const list = cells.get(key)
    if (list) list.push(v)
    else cells.set(key, [v])
  }
  return {
    vertexCount: nv,
    xs: raw.xs,
    ys: raw.ys,
    adjStart,
    adj,
    adjLen,
    adjTier,
    adjFlags,
    adjEdge,
    cellSize: CELL,
    cells,
  }
}

/** Nearest routable vertex within maxUnits, or -1. `allowed` filters candidates. */
export function nearestVertex(
  g: RoadGraph,
  x: number,
  y: number,
  maxUnits: number,
  allowed?: (v: number) => boolean,
): number {
  const cx = Math.floor(x / g.cellSize)
  const cy = Math.floor(y / g.cellSize)
  const reach = Math.ceil(maxUnits / g.cellSize)
  let best = -1
  let bestD = maxUnits * maxUnits
  for (let ring = 0; ring <= reach; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue
        const list = g.cells.get(cellKey(cx + dx, cy + dy))
        if (!list) continue
        for (const v of list) {
          if (allowed && !allowed(v)) continue
          const d = (g.xs[v] - x) ** 2 + (g.ys[v] - y) ** 2
          if (d < bestD) {
            bestD = d
            best = v
          }
        }
      }
    }
    // A hit in ring r can still be beaten by ring r + 1, but not by anything further.
    if (best !== -1 && (ring + 1) * g.cellSize > Math.sqrt(bestD) + g.cellSize)
      break
  }
  return best
}

/** Connected components of a road graph: `id` per vertex, `size` per component. */
export interface Components {
  id: Int32Array
  size: Array<number>
}

const componentCache = new WeakMap<RoadGraph, Components>()

/** Connected components, ignoring closures. Computed once per graph. */
export function components(g: RoadGraph): Components {
  const cached = componentCache.get(g)
  if (cached) return cached
  const id = new Int32Array(g.vertexCount).fill(-1)
  const size: Array<number> = []
  const stack: Array<number> = []
  for (let s = 0; s < g.vertexCount; s++) {
    if (id[s] !== -1) continue
    const c = size.length
    let n = 0
    id[s] = c
    stack.push(s)
    while (stack.length > 0) {
      const v = stack.pop()!
      n++
      for (let i = g.adjStart[v]; i < g.adjStart[v + 1]; i++) {
        const w = g.adj[i]
        if (id[w] === -1) {
          id[w] = c
          stack.push(w)
        }
      }
    }
    size.push(n)
  }
  const out = { id, size }
  componentCache.set(g, out)
  return out
}

/** The largest component with a vertex within maxUnits of the point, or -1. */
export function largestComponentNear(
  g: RoadGraph,
  comp: Components,
  x: number,
  y: number,
  maxUnits: number,
  allowed?: (v: number) => boolean,
): number {
  const cx = Math.floor(x / g.cellSize)
  const cy = Math.floor(y / g.cellSize)
  const reach = Math.ceil(maxUnits / g.cellSize)
  const r2 = maxUnits * maxUnits
  let best = -1
  for (let dx = -reach; dx <= reach; dx++) {
    for (let dy = -reach; dy <= reach; dy++) {
      for (const v of g.cells.get(cellKey(cx + dx, cy + dy)) ?? []) {
        if ((g.xs[v] - x) ** 2 + (g.ys[v] - y) ** 2 > r2) continue
        if (allowed && !allowed(v)) continue
        const c = comp.id[v]
        if (best === -1 || comp.size[c] > comp.size[best]) best = c
      }
    }
  }
  return best
}

export interface SpeedProfile {
  /** Road speed in m/s. */
  road: number
  offRoad: number
}

/** Paved +5%, dirt +2.5% (wiki). ESTIMATE: mud roads at 80%. */
export const TIER_FACTOR: Record<number, number> = { 1: 0.8, 2: 1.025, 3: 1.05 }

export interface RouteOptions {
  speed: SpeedProfile
  /** Vertices that may not be entered (enemy ground, blocked points). */
  blocked?: (v: number) => boolean
  /** Per input edge (adjEdge): 1 when it may not be used, e.g. a destroyed bridge. */
  blockedEdge?: Uint8Array | null
}

class MinHeap {
  private keys: Array<number> = []
  private vals: Array<number> = []
  get size() {
    return this.keys.length
  }
  push(key: number, val: number) {
    const { keys, vals } = this
    let i = keys.length
    keys.push(key)
    vals.push(val)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (keys[p] <= key) break
      keys[i] = keys[p]
      vals[i] = vals[p]
      i = p
    }
    keys[i] = key
    vals[i] = val
  }
  pop(): [number, number] {
    const { keys, vals } = this
    const top: [number, number] = [keys[0], vals[0]]
    const key = keys.pop()!
    const val = vals.pop()!
    const n = keys.length
    if (n > 0) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= n) break
        if (c + 1 < n && keys[c + 1] < keys[c]) c++
        if (keys[c] >= key) break
        keys[i] = keys[c]
        vals[i] = vals[c]
        i = c
      }
      keys[i] = key
      vals[i] = val
    }
    return top
  }
}

export interface ShortestPaths {
  source: number
  /** Travel seconds from the source; Infinity when unreachable. */
  time: Float64Array
  prev: Int32Array
}

/** Dijkstra from one vertex over travel time. */
export function shortestPaths(
  g: RoadGraph,
  source: number,
  opts: RouteOptions,
): ShortestPaths {
  const time = new Float64Array(g.vertexCount).fill(Infinity)
  const prev = new Int32Array(g.vertexCount).fill(-1)
  const heap = new MinHeap()
  time[source] = 0
  heap.push(0, source)
  while (heap.size > 0) {
    const [t, v] = heap.pop()
    if (t > time[v]) continue
    for (let i = g.adjStart[v]; i < g.adjStart[v + 1]; i++) {
      const w = g.adj[i]
      if (opts.blocked && opts.blocked(w)) continue
      if (opts.blockedEdge && opts.blockedEdge[g.adjEdge[i]]) continue
      const nt =
        t + g.adjLen[i] / (opts.speed.road * (TIER_FACTOR[g.adjTier[i]] ?? 1))
      if (nt < time[w]) {
        time[w] = nt
        prev[w] = v
        heap.push(nt, w)
      }
    }
  }
  return { source, time, prev }
}

export interface PathResult {
  vertices: Array<number>
  metres: number
}

export function pathTo(
  g: RoadGraph,
  paths: ShortestPaths,
  target: number,
): PathResult | null {
  if (!Number.isFinite(paths.time[target])) return null
  const vertices: Array<number> = []
  for (let v = target; v !== -1; v = paths.prev[v]) vertices.push(v)
  vertices.reverse()
  let metres = 0
  for (let i = 1; i < vertices.length; i++) {
    metres +=
      Math.hypot(
        g.xs[vertices[i]] - g.xs[vertices[i - 1]],
        g.ys[vertices[i]] - g.ys[vertices[i - 1]],
      ) * METRES_PER_UNIT
  }
  return { vertices, metres }
}
