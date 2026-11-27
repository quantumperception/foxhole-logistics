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

interface Node {
  x: number
  y: number
  vertex: number
  connectorMetres: number
}

export function travelSeconds(cost: TravelCost, speed: SpeedProfile): number {
  if (!Number.isFinite(cost.roadCost)) return Infinity
  return cost.roadCost / speed.road + cost.offRoadMetres / speed.offRoad
}

export class Router {
  private nodes = new Map<string, Node>()
  private searches = new Map<number, ShortestPaths>()
  private costs = new Map<string, TravelCost>()

  constructor(
    private graph: RoadGraph | null,
    private blocked?: (v: number) => boolean,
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
    this.nodes.set(id, { x, y, vertex, connectorMetres })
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
}
