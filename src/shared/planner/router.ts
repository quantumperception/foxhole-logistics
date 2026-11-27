// Travel costs between named points over the road graph, with straight-line fallbacks
// where there is no road data. Costs are speed-independent so one search serves every
// vehicle: time = roadCost / roadSpeed + offRoadMetres / offRoadSpeed.

import { METRES_PER_UNIT } from '../hex-layout'
import { nearestVertex, pathTo, shortestPaths } from './road-graph'
import type { RoadGraph, ShortestPaths, SpeedProfile } from './road-graph'

/** How far (world units) a site may be from a road and still snap to it. ~260 m. */
export const SNAP_MAX_UNITS = 120

/** ESTIMATE: straight-line legs are this much longer when driven. */
const DETOUR_FACTOR = 1.3

export interface TravelCost {
  /** Tier-weighted road metres: divide by road speed for seconds. Infinity = no route. */
  roadCost: number
  offRoadMetres: number
  /** Straight-line guess because road data is missing at one end. */
  approximate: boolean
}

/** How far (world units) a seaport may be from navigable water. ~320 m. */
export const SEA_SNAP_UNITS = 150

interface Node {
  x: number
  y: number
  vertex: number
  connectorMetres: number
  /** Seaports only: nearest sea-graph vertex, or -1. */
  seaVertex: number
  seaConnectorMetres: number
}

/** Ships between seaports. Only the router needs to know how a ship is timed. */
export interface SeaOptions {
  graph: RoadGraph
  /** Ship speed in m/s. */
  speed: number
  /** Seconds to load or unload at a seaport. */
  transferSec: number
}

/** One trip between two points, possibly truck - ship - truck. */
export interface Journey {
  /** Truck seconds for one traversal, both land parts together. Infinity = no route. */
  landSec: number
  /** Ship seconds for one traversal including loading and unloading; 0 without a ship. */
  seaSec: number
  via: { from: string; to: string } | null
  /** Straight-line guess because road data is missing (never true for a ship journey). */
  approximate: boolean
}

export interface JourneySegment {
  mode: 'land' | 'sea'
  path: Array<[number, number]>
  metres: number
}

export function travelSeconds(cost: TravelCost, speed: SpeedProfile): number {
  if (!Number.isFinite(cost.roadCost)) return Infinity
  return cost.roadCost / speed.road + cost.offRoadMetres / speed.offRoad
}

export class Router {
  private nodes = new Map<string, Node>()
  private searches = new Map<number, ShortestPaths>()
  private seaSearches = new Map<number, ShortestPaths>()
  private costs = new Map<string, TravelCost>()
  private ports: Array<string> = []
  private journeys = new Map<SpeedProfile, Map<string, Journey>>()

  constructor(
    private graph: RoadGraph | null,
    private blocked?: (v: number) => boolean,
    private sea: SeaOptions | null = null,
  ) {}

  /** Register a point. `ignoreBlocked` lets a start point sit on blocked ground. */
  add(id: string, x: number, y: number, ignoreBlocked = false): void {
    if (this.nodes.has(id)) return
    let vertex = -1
    let connectorMetres = 0
    if (this.graph) {
      const blocked = this.blocked
      vertex = nearestVertex(
        this.graph,
        x,
        y,
        SNAP_MAX_UNITS,
        blocked && !ignoreBlocked ? (v) => !blocked(v) : undefined,
      )
      if (vertex !== -1) {
        connectorMetres =
          Math.hypot(this.graph.xs[vertex] - x, this.graph.ys[vertex] - y) *
          METRES_PER_UNIT
      }
    }
    this.nodes.set(id, {
      x,
      y,
      vertex,
      connectorMetres,
      seaVertex: -1,
      seaConnectorMetres: 0,
    })
  }

  /** Marks a point added with `add` as a seaport. Ignored without a sea graph. */
  addPort(id: string): void {
    const sea = this.sea
    const n = this.node(id)
    if (!sea || n.seaVertex !== -1) return
    const v = nearestVertex(sea.graph, n.x, n.y, SEA_SNAP_UNITS)
    if (v === -1) return
    n.seaVertex = v
    n.seaConnectorMetres =
      Math.hypot(sea.graph.xs[v] - n.x, sea.graph.ys[v] - n.y) * METRES_PER_UNIT
    this.ports.push(id)
    this.journeys.clear()
  }

  has(id: string): boolean {
    return this.nodes.has(id)
  }

  private node(id: string): Node {
    const n = this.nodes.get(id)
    if (!n) throw new Error(`router: unknown point ${id}`)
    return n
  }

  private search(vertex: number): ShortestPaths {
    let s = this.searches.get(vertex)
    if (!s) {
      // Speed 1 m/s turns travel time into tier-weighted metres.
      s = shortestPaths(this.graph!, vertex, {
        speed: { road: 1, offRoad: 1 },
        blocked: this.blocked,
      })
      this.searches.set(vertex, s)
    }
    return s
  }

  cost(fromId: string, toId: string): TravelCost {
    if (fromId === toId) {
      return { roadCost: 0, offRoadMetres: 0, approximate: false }
    }
    const key = `${fromId}|${toId}`
    const cached = this.costs.get(key)
    if (cached) return cached
    const a = this.node(fromId)
    const b = this.node(toId)
    const straight = Math.hypot(a.x - b.x, a.y - b.y) * METRES_PER_UNIT
    let cost: TravelCost
    if (!this.graph || a.vertex === -1 || b.vertex === -1) {
      cost = {
        roadCost: straight * DETOUR_FACTOR,
        offRoadMetres: 0,
        approximate: true,
      }
    } else if (a.vertex === b.vertex) {
      cost = { roadCost: 0, offRoadMetres: straight, approximate: false }
    } else {
      const t = this.search(a.vertex).time[b.vertex]
      cost = {
        roadCost: t,
        offRoadMetres: a.connectorMetres + b.connectorMetres,
        approximate: false,
      }
    }
    this.costs.set(key, cost)
    return cost
  }

  /** Polyline in world coordinates and its real length in metres. */
  path(
    fromId: string,
    toId: string,
  ): { points: Array<[number, number]>; metres: number } {
    const a = this.node(fromId)
    const b = this.node(toId)
    const straight = {
      points: [
        [a.x, a.y],
        [b.x, b.y],
      ] as Array<[number, number]>,
      metres: Math.hypot(a.x - b.x, a.y - b.y) * METRES_PER_UNIT,
    }
    if (!this.graph || a.vertex === -1 || b.vertex === -1) {
      return { ...straight, metres: straight.metres * DETOUR_FACTOR }
    }
    if (a.vertex === b.vertex) return straight
    const found = pathTo(this.graph, this.search(a.vertex), b.vertex)
    if (!found) return straight
    const g = this.graph
    return {
      points: [
        [a.x, a.y],
        ...found.vertices.map((v): [number, number] => [g.xs[v], g.ys[v]]),
        [b.x, b.y],
      ],
      metres: found.metres + a.connectorMetres + b.connectorMetres,
    }
  }

  private seaSearch(vertex: number): ShortestPaths {
    let s = this.seaSearches.get(vertex)
    if (!s) {
      s = shortestPaths(this.sea!.graph, vertex, {
        speed: { road: 1, offRoad: 1 },
      })
      this.seaSearches.set(vertex, s)
    }
    return s
  }

  /** Ship seconds one way between two seaports, loading and unloading included. */
  private seaSeconds(fromPort: string, toPort: string): number {
    const sea = this.sea!
    const a = this.node(fromPort)
    const b = this.node(toPort)
    const metres = this.seaSearch(a.seaVertex).time[b.seaVertex]
    if (!Number.isFinite(metres)) return Infinity
    return (
      (metres + a.seaConnectorMetres + b.seaConnectorMetres) / sea.speed +
      2 * sea.transferSec
    )
  }

  /**
   * Quickest way between two points for a truck at `speed`: by road alone, or by road to a
   * seaport, ship to another seaport and road on. A port is only used when it is joined
   * to the point by real roads, never by a straight-line guess.
   */
  journey(fromId: string, toId: string, speed: SpeedProfile): Journey {
    let cache = this.journeys.get(speed)
    if (!cache) {
      cache = new Map()
      this.journeys.set(speed, cache)
    }
    const key = `${fromId}|${toId}`
    const hit = cache.get(key)
    if (hit) return hit
    const direct = this.cost(fromId, toId)
    let best: Journey = {
      landSec: travelSeconds(direct, speed),
      seaSec: 0,
      via: null,
      approximate: direct.approximate,
    }
    if (fromId !== toId && this.ports.length >= 2) {
      let bestTotal = best.landSec
      const reach = (a: string, b: string) => {
        const c = this.cost(a, b)
        return c.approximate ? Infinity : travelSeconds(c, speed)
      }
      for (const p1 of this.ports) {
        const toPort = reach(fromId, p1)
        if (!Number.isFinite(toPort) || toPort >= bestTotal) continue
        for (const p2 of this.ports) {
          if (p1 === p2) continue
          const fromPort = reach(p2, toId)
          const sea = this.seaSeconds(p1, p2)
          const total = toPort + sea + fromPort
          if (total < bestTotal) {
            bestTotal = total
            best = {
              landSec: toPort + fromPort,
              seaSec: sea,
              via: { from: p1, to: p2 },
              approximate: false,
            }
          }
        }
      }
    }
    cache.set(key, best)
    return best
  }

  /** The route `journey` chose, as drawable segments with their real lengths. */
  journeyPath(
    fromId: string,
    toId: string,
    speed: SpeedProfile,
  ): {
    points: Array<[number, number]>
    metres: number
    segments: Array<JourneySegment>
    via: { from: string; to: string } | null
  } {
    const j = this.journey(fromId, toId, speed)
    if (!j.via) {
      const p = this.path(fromId, toId)
      return {
        ...p,
        segments: [{ mode: 'land', path: p.points, metres: p.metres }],
        via: null,
      }
    }
    const sea = this.sea!
    const a = this.node(j.via.from)
    const b = this.node(j.via.to)
    const found = pathTo(sea.graph, this.seaSearch(a.seaVertex), b.seaVertex)!
    const g = sea.graph
    const seaPath: Array<[number, number]> = [
      [a.x, a.y],
      ...found.vertices.map((v): [number, number] => [g.xs[v], g.ys[v]]),
      [b.x, b.y],
    ]
    const seaMetres = found.metres + a.seaConnectorMetres + b.seaConnectorMetres
    const first = this.path(fromId, j.via.from)
    const last = this.path(j.via.to, toId)
    const segments: Array<JourneySegment> = [
      { mode: 'land', path: first.points, metres: first.metres },
      { mode: 'sea', path: seaPath, metres: seaMetres },
      { mode: 'land', path: last.points, metres: last.metres },
    ]
    return {
      points: segments.flatMap((s) => s.path),
      metres: segments.reduce((m, s) => m + s.metres, 0),
      segments,
      via: j.via,
    }
  }
}
