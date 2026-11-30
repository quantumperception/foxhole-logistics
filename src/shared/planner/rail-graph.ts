// The user's rail links as a graph trains route over. It uses the road graph's format,
// so the same search, masks and control lookups work on it. Stations are vertices; drawn
// track is one edge per segment; a straight link is cut into short pieces (so a blocked
// point or enemy ground on its line cuts it) whose lengths carry the detour estimate.

import { METRES_PER_UNIT } from '../hex-layout'
import {
  isStationEnd,
  isStraightLink,
  junctionOnTrack,
  linkPolyline,
  railLinkStatus,
} from '../rail'
import { buildGraph } from './road-graph'
import { DETOUR_FACTOR } from './router'
import type { RailLink, RailLinkStatus, RailStation } from '../rail'
import type { RoadGraph } from './road-graph'

/** Edge flag on the rail graph: part of a straight link, so its length is an estimate. */
export const RAIL_APPROX = 2

/** Straight links get a vertex at least this often (world units), ~107 m. */
const STRAIGHT_STEP_UNITS = 50

export interface RailNetwork {
  graph: RoadGraph
  /** Rail vertex of each usable station (pinned site id). */
  stationVertex: Map<string, number>
  status: Map<string, RailLinkStatus>
}

export function buildRailGraph(
  stations: ReadonlyArray<RailStation>,
  links: ReadonlyArray<RailLink>,
): RailNetwork {
  const byId = new Map(stations.map((s) => [s.id, s]))
  const status = railLinkStatus(links, stations)
  const usable = links.filter((l) => status.get(l.id)?.ok)
  const xs: Array<number> = []
  const ys: Array<number> = []
  const vertex = (x: number, y: number) => {
    xs.push(x)
    ys.push(y)
    return xs.length - 1
  }
  const stationVertex = new Map<string, number>()
  for (const s of stations) stationVertex.set(s.id, vertex(s.wx, s.wy))

  const a: Array<number> = []
  const b: Array<number> = []
  const lengths: Array<number> = []
  const flags: Array<number> = []
  const edge = (u: number, v: number, metres: number, flag: number) => {
    if (u === v) return
    a.push(u)
    b.push(v)
    lengths.push(metres)
    flags.push(flag)
  }
  const dist = (u: number, v: number) =>
    Math.hypot(xs[u] - xs[v], ys[u] - ys[v]) * METRES_PER_UNIT

  // Drawn track: a chain of vertices per link. Station ends use the station's vertex.
  const lines = new Map<string, Array<[number, number]>>()
  const chains = new Map<string, Array<number>>()
  for (const link of usable) {
    if (isStraightLink(link)) continue
    const line = linkPolyline(link, byId)
    if (!line) continue
    lines.set(link.id, line)
    chains.set(
      link.id,
      line.map(([x, y], i) => {
        const end = i === 0 ? link.from : i === line.length - 1 ? link.to : null
        return end && isStationEnd(end)
          ? stationVertex.get(end.station)!
          : vertex(x, y)
      }),
    )
  }

  // Junctions: weld each junction end onto the track it meets, splitting that segment.
  const splits = new Map<string, Array<{ k: number; t: number; v: number }>>()
  for (const link of usable) {
    const chain = chains.get(link.id)
    if (!chain) continue
    ;[link.from, link.to].forEach((end, side) => {
      if (isStationEnd(end)) return
      const hit = junctionOnTrack(end.junction, link.id, lines)
      if (!hit) return
      const target = chains.get(hit.linkId)!
      let v: number
      if (hit.t < 1e-6) v = target[hit.segment]
      else if (hit.t > 1 - 1e-6) v = target[hit.segment + 1]
      else {
        const list = splits.get(hit.linkId) ?? []
        const same = list.find(
          (s) => s.k === hit.segment && Math.abs(s.t - hit.t) < 1e-6,
        )
        v = same ? same.v : vertex(hit.point[0], hit.point[1])
        if (!same) list.push({ k: hit.segment, t: hit.t, v })
        splits.set(hit.linkId, list)
      }
      chain[side === 0 ? 0 : chain.length - 1] = v
    })
  }

  for (const [id, chain] of chains) {
    const cuts = (splits.get(id) ?? []).sort((p, q) => p.k - q.k || p.t - q.t)
    let c = 0
    for (let k = 0; k + 1 < chain.length; k++) {
      let prev = chain[k]
      for (; c < cuts.length && cuts[c].k === k; c++) {
        edge(prev, cuts[c].v, dist(prev, cuts[c].v), 0)
        prev = cuts[c].v
      }
      edge(prev, chain[k + 1], dist(prev, chain[k + 1]), 0)
    }
  }

  // Straight links: short pieces along the line, each its straight length times the detour.
  for (const link of usable) {
    if (!isStraightLink(link)) continue
    const from = stationVertex.get((link.from as { station: string }).station)!
    const to = stationVertex.get((link.to as { station: string }).station)!
    const n = Math.max(
      1,
      Math.ceil(
        Math.hypot(xs[to] - xs[from], ys[to] - ys[from]) / STRAIGHT_STEP_UNITS,
      ),
    )
    let prev = from
    for (let i = 1; i <= n; i++) {
      const v =
        i === n
          ? to
          : vertex(
              xs[from] + ((xs[to] - xs[from]) * i) / n,
              ys[from] + ((ys[to] - ys[from]) * i) / n,
            )
      edge(prev, v, dist(prev, v) * DETOUR_FACTOR, RAIL_APPROX)
      prev = v
    }
  }

  const graph = buildGraph({
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(a),
    edgesB: Uint32Array.from(b),
    tiers: new Uint8Array(a.length),
    flags: Uint8Array.from(flags),
    lengths: Float32Array.from(lengths),
  })
  // Only stations that some usable link reaches can load a train.
  for (const [id, v] of stationVertex) {
    if (graph.adjStart[v + 1] === graph.adjStart[v]) stationVertex.delete(id)
  }
  return { graph, stationVertex, status }
}
