// Travel costs between named points over the road graph, with straight-line fallbacks
// where there is no road data. Costs are speed-independent so one search serves every
// vehicle: time = roadCost / roadSpeed + offRoadMetres / offRoadSpeed. Ports join the road
// graph to the sea graph; one router serves every truck, every ship and land-only legs.

import { METRES_PER_UNIT } from '../hex-layout'
import { bridgesOnPath } from './bridges'
import { nearestVertex, pathTo, shortestPaths } from './road-graph'
import { polylineLength, seaCells, smoothPath, waterAlong } from './sea-path'
import type { Bridge, BridgeIndex } from './bridges'
import type { RoadGraph, ShortestPaths, SpeedProfile } from './road-graph'
import type { SeaCells } from './sea-path'

/** How far (world units) a site may be from a road and still snap to it. ~260 m. */
export const SNAP_MAX_UNITS = 120

/** ESTIMATE: straight-line legs are this much longer when driven. */
const DETOUR_FACTOR = 1.3

/**
 * A straight-line guess that crosses more open water than this is not drivable: it would
 * put a truck in the sea. Less is a river mouth, inlet or bridge the line clips. ~220 m.
 */
export const MAX_WATER_CROSSING_UNITS = 100

export interface TravelCost {
  /** Tier-weighted road metres: divide by road speed for seconds. Infinity = no route. */
  roadCost: number
  offRoadMetres: number
  /** Straight-line guess because road data is missing at one end. */
  approximate: boolean
}

/** How far (world units) a port may be from navigable water. ~320 m. */
export const SEA_SNAP_UNITS = 150

/**
 * Water within this distance of a port may be entered even when it is closed to ships
 * (enemy coast), so a port near the front can still load and unload. ~430 m.
 */
export const PORT_APPROACH_UNITS = 200

interface Node {
  x: number
  y: number
  vertex: number
  connectorMetres: number
  /** Ports only: nearest sea-graph vertex, or -1. */
  seaVertex: number
  seaConnectorMetres: number
  /** Ports only: seconds to load or unload here. */
  transferSec: number
}

/** The water ships sail on, and which of it is closed or dangerous. */
export interface SeaNetwork {
  graph: RoadGraph
  /** Grid cell size of the sea graph in world units; enables path straightening. */
  cell?: number
  /** Water ships may not enter (enemy coast in safe mode, blocked points). */
  blocked?: (v: number) => boolean
  /** Water near enemy-held coast, flagged when a route crosses it. */
  danger?: (v: number) => boolean
}

/** Road-graph extras: edges that are cut, and the bridges to report on paths. */
export interface RoadExtras {
  /** Per input edge: 1 when it may not be used (a destroyed bridge). */
  blockedEdge?: Uint8Array | null
  bridges?: BridgeIndex | null
}

/** A road path, with the bridges it crosses in order. */
export interface RoadPath {
  points: Array<[number, number]>
  metres: number
  bridges: Array<Bridge>
}

/** A ship as the router needs it. */
export interface ShipSpeed {
  /** Speed on water in m/s. */
  speed: number
}

/** One trip between two points, possibly truck - ship - truck. */
export interface Journey {
  /** Truck seconds for one traversal, both land parts together. Infinity = no route. */
  landSec: number
  /** Ship seconds for one traversal including loading and unloading; 0 without a ship. */
  seaSec: number
  /** Loading plus unloading seconds, part of seaSec. */
  portSec: number
  via: { from: string; to: string } | null
  /** A land part is a straight-line guess because road data is missing. */
  approximate: boolean
  /** The sailed part passes enemy-held coast. */
  enemyCoast: boolean
}

export interface JourneySegment {
  mode: 'land' | 'sea'
  path: Array<[number, number]>
  metres: number
}

/** A carrier network between terminals (ports for ships), as `journey` searches it. */
interface TransferMode {
  terminals: ReadonlyArray<string>
  /** Carrier speed in m/s. */
  speed: number
  route: (from: string, to: string) => SeaRoute | null
}

interface TransferChoice {
  from: string
  to: string
  /** Truck seconds to the first terminal and from the second. */
  landSec: number
  /** Carrier seconds including handling at both terminals. */
  transferSec: number
  handlingSec: number
  route: SeaRoute
  approximate: boolean
}

interface SeaRoute {
  points: Array<[number, number]>
  metres: number
  enemyCoast: boolean
}

export function travelSeconds(cost: TravelCost, speed: SpeedProfile): number {
  if (!Number.isFinite(cost.roadCost)) return Infinity
  return cost.roadCost / speed.road + cost.offRoadMetres / speed.offRoad
}

export class Router {
  private nodes = new Map<string, Node>()
  private searches = new Map<number, ShortestPaths>()
  private seaSearches = new Map<number, ShortestPaths>()
  private seaRoutes = new Map<string, SeaRoute | null>()
  private costs = new Map<string, TravelCost>()
  private ports: Array<string> = []
  /** Water near a port, open to ships even when closed otherwise. */
  private approach = new Set<number>()
  private cells: SeaCells | null = null
  private journeys = new Map<SpeedProfile, Map<string, Journey>>()

  constructor(
    private graph: RoadGraph | null,
    private blocked?: (v: number) => boolean,
    private sea: SeaNetwork | null = null,
    private roads: RoadExtras = {},
  ) {
    if (sea?.cell) this.cells = seaCells(sea.graph, sea.cell)
  }

  get hasSea(): boolean {
    return this.sea !== null
  }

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
      transferSec: 0,
    })
  }

  /** Marks a point added with `add` as a port. Ignored without a sea graph. */
  addPort(id: string, transferSec: number): void {
    const sea = this.sea
    const n = this.node(id)
    if (!sea || n.seaVertex !== -1) return
    const v = nearestVertex(sea.graph, n.x, n.y, SEA_SNAP_UNITS)
    if (v === -1) return
    n.seaVertex = v
    n.seaConnectorMetres =
      Math.hypot(sea.graph.xs[v] - n.x, sea.graph.ys[v] - n.y) * METRES_PER_UNIT
    n.transferSec = transferSec
    this.ports.push(id)
    if (sea.blocked) {
      const g = sea.graph
      const r = PORT_APPROACH_UNITS
      const reach = Math.ceil(r / g.cellSize)
      const cx = Math.floor(n.x / g.cellSize)
      const cy = Math.floor(n.y / g.cellSize)
      for (let dx = -reach; dx <= reach; dx++) {
        for (let dy = -reach; dy <= reach; dy++) {
          const list = g.cells.get(
            (cx + dx + 32768) * 65536 + (cy + dy + 32768),
          )
          for (const w of list ?? []) {
            if ((g.xs[w] - n.x) ** 2 + (g.ys[w] - n.y) ** 2 <= r * r) {
              this.approach.add(w)
            }
          }
        }
      }
    }
    // A new port changes which water is open, so earlier sea answers are stale.
    this.seaSearches.clear()
    this.seaRoutes.clear()
    this.journeys.clear()
  }

  has(id: string): boolean {
    return this.nodes.has(id)
  }

  isPort(id: string): boolean {
    return (this.nodes.get(id)?.seaVertex ?? -1) !== -1
  }

  /** Whether a truck can get from the point to any port, the way `journey` would. */
  reachesPort(id: string): boolean {
    return this.ports.some((p) => {
      const c = this.cost(id, p)
      return (
        Number.isFinite(c.roadCost) && (!c.approximate || this.cells !== null)
      )
    })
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
        blockedEdge: this.roads.blockedEdge,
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
      // With the water grid known, a guess across the sea is no route rather than a drive.
      const wet = this.cells
        ? waterAlong(this.cells, [a.x, a.y], [b.x, b.y])
        : 0
      cost = {
        roadCost:
          wet > MAX_WATER_CROSSING_UNITS ? Infinity : straight * DETOUR_FACTOR,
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
  path(fromId: string, toId: string): RoadPath {
    const a = this.node(fromId)
    const b = this.node(toId)
    const straight = {
      points: [
        [a.x, a.y],
        [b.x, b.y],
      ] as Array<[number, number]>,
      metres: Math.hypot(a.x - b.x, a.y - b.y) * METRES_PER_UNIT,
      bridges: [],
    }
    if (!this.graph || a.vertex === -1 || b.vertex === -1) {
      return { ...straight, metres: straight.metres * DETOUR_FACTOR }
    }
    if (a.vertex === b.vertex) return straight
    const found = pathTo(this.graph, this.search(a.vertex), b.vertex)
    if (!found) return straight
    const g = this.graph
    const bridges = this.roads.bridges
    return {
      points: [
        [a.x, a.y],
        ...found.vertices.map((v): [number, number] => [g.xs[v], g.ys[v]]),
        [b.x, b.y],
      ],
      metres: found.metres + a.connectorMetres + b.connectorMetres,
      bridges: bridges ? bridgesOnPath(g, bridges, found.vertices) : [],
    }
  }

  private seaSearch(vertex: number): ShortestPaths {
    let s = this.seaSearches.get(vertex)
    if (!s) {
      const closed = this.sea!.blocked
      const approach = this.approach
      s = shortestPaths(this.sea!.graph, vertex, {
        speed: { road: 1, offRoad: 1 },
        blocked: closed && ((v) => closed(v) && !approach.has(v)),
      })
      this.seaSearches.set(vertex, s)
    }
    return s
  }

  /** The water between two ports, straightened where the grid allows; null = none. */
  private seaRoute(fromPort: string, toPort: string): SeaRoute | null {
    const key = `${fromPort}|${toPort}`
    const hit = this.seaRoutes.get(key)
    if (hit !== undefined) return hit
    const sea = this.sea!
    const g = sea.graph
    const a = this.node(fromPort)
    const b = this.node(toPort)
    const found = pathTo(g, this.seaSearch(a.seaVertex), b.seaVertex)
    let route: SeaRoute | null = null
    if (found) {
      const water = found.vertices.map((v): [number, number] => [
        g.xs[v],
        g.ys[v],
      ])
      const sailed = this.cells ? smoothPath(water, this.cells) : water
      const danger = sea.danger
      route = {
        points: [[a.x, a.y], ...sailed, [b.x, b.y]],
        metres:
          (this.cells
            ? polylineLength(sailed) * METRES_PER_UNIT
            : found.metres) +
          a.seaConnectorMetres +
          b.seaConnectorMetres,
        enemyCoast:
          danger !== undefined &&
          found.vertices.some((v) => danger(v) && !this.approach.has(v)),
      }
    }
    this.seaRoutes.set(key, route)
    return route
  }

  /**
   * Quickest way between two points for a truck at `speed`: by road alone, or, with a
   * ship, by road to a port, ship to another port and road on. A port is joined to a point
   * by real roads, or by a straight-line guess only when the water grid shows that line
   * stays on land; without the grid, guesses never reach a port.
   */
  journey(
    fromId: string,
    toId: string,
    speed: SpeedProfile,
    ship: ShipSpeed | null = null,
  ): Journey {
    let cache = this.journeys.get(speed)
    if (!cache) {
      cache = new Map()
      this.journeys.set(speed, cache)
    }
    const key = `${fromId}|${toId}|${ship ? ship.speed : 'land'}`
    const hit = cache.get(key)
    if (hit) return hit
    const direct = this.cost(fromId, toId)
    let best: Journey = {
      landSec: travelSeconds(direct, speed),
      seaSec: 0,
      portSec: 0,
      via: null,
      approximate: direct.approximate,
      enemyCoast: false,
    }
    if (ship && this.sea && fromId !== toId) {
      const found = this.viaTerminals(fromId, toId, speed, best.landSec, {
        terminals: this.ports,
        speed: ship.speed,
        route: (a, b) => this.seaRoute(a, b),
      })
      if (found) {
        best = {
          landSec: found.landSec,
          seaSec: found.transferSec,
          portSec: found.handlingSec,
          via: { from: found.from, to: found.to },
          approximate: found.approximate,
          enemyCoast: found.route.enemyCoast,
        }
      }
    }
    cache.set(key, best)
    return best
  }

  /**
   * Best road - carrier - road trip through a pair of terminals that beats `bestTotal`
   * seconds, or null. A terminal is joined to a point by real roads, or by a straight-line
   * guess only when the water grid shows that line stays on land; without the grid,
   * guesses never reach a terminal.
   */
  private viaTerminals(
    fromId: string,
    toId: string,
    speed: SpeedProfile,
    bestTotal: number,
    mode: TransferMode,
  ): TransferChoice | null {
    if (mode.terminals.length < 2) return null
    let best: TransferChoice | null = null
    const reach = (a: string, b: string) => {
      const c = this.cost(a, b)
      return c.approximate && !this.cells ? Infinity : travelSeconds(c, speed)
    }
    for (const p1 of mode.terminals) {
      const toTerminal = reach(fromId, p1)
      if (!Number.isFinite(toTerminal) || toTerminal >= bestTotal) continue
      const n1 = this.node(p1)
      for (const p2 of mode.terminals) {
        if (p1 === p2) continue
        const n2 = this.node(p2)
        const fromTerminal = reach(p2, toId)
        const handlingSec = n1.transferSec + n2.transferSec
        // A straight line is the shortest a carrier can travel: skip pairs that cannot win.
        const floor =
          toTerminal +
          fromTerminal +
          handlingSec +
          (Math.hypot(n1.x - n2.x, n1.y - n2.y) * METRES_PER_UNIT) / mode.speed
        if (!(floor < bestTotal)) continue
        const route = mode.route(p1, p2)
        if (!route) continue
        const transferSec = route.metres / mode.speed + handlingSec
        const total = toTerminal + transferSec + fromTerminal
        if (total < bestTotal) {
          bestTotal = total
          best = {
            from: p1,
            to: p2,
            landSec: toTerminal + fromTerminal,
            transferSec,
            handlingSec,
            route,
            approximate:
              this.cost(fromId, p1).approximate ||
              this.cost(p2, toId).approximate,
          }
        }
      }
    }
    return best
  }

  /** The route `journey` chose, as drawable segments with their real lengths. */
  journeyPath(
    fromId: string,
    toId: string,
    speed: SpeedProfile,
    ship: ShipSpeed | null = null,
  ): {
    points: Array<[number, number]>
    metres: number
    segments: Array<JourneySegment>
    via: { from: string; to: string } | null
    bridges: Array<Bridge>
  } {
    const j = this.journey(fromId, toId, speed, ship)
    if (!j.via) {
      const p = this.path(fromId, toId)
      return {
        ...p,
        segments: [{ mode: 'land', path: p.points, metres: p.metres }],
        via: null,
      }
    }
    const sailed = this.seaRoute(j.via.from, j.via.to)!
    const first = this.path(fromId, j.via.from)
    const last = this.path(j.via.to, toId)
    const segments: Array<JourneySegment> = [
      { mode: 'land', path: first.points, metres: first.metres },
      { mode: 'sea', path: sailed.points, metres: sailed.metres },
      { mode: 'land', path: last.points, metres: last.metres },
    ]
    return {
      points: segments.flatMap((s) => s.path),
      metres: segments.reduce((m, s) => m + s.metres, 0),
      segments,
      via: j.via,
      bridges: [...first.bridges, ...last.bridges],
    }
  }
}
