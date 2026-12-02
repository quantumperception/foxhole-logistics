// Travel costs between named points over the road graph, with straight-line fallbacks
// where there is no road data. Costs are speed-independent so one search serves every
// vehicle: time = roadCost / roadSpeed + offRoadMetres / offRoadSpeed. Ports join the road
// graph to the sea graph; one router serves every truck, every ship and land-only legs.

import { METRES_PER_UNIT } from '../hex-layout'
import { bridgesOnPath } from './bridges'
import {
  components,
  largestComponentNear,
  nearestVertex,
  pathTo,
  shortestPaths,
} from './road-graph'
import { polylineLength, seaCells, smoothPath, waterAlong } from './sea-path'
import type { Bridge, BridgeIndex } from './bridges'
import type { RailNetwork } from './rail-graph'
import type { RoadGraph, ShortestPaths, SpeedProfile } from './road-graph'
import type { SeaCells } from './sea-path'

/** How far (world units) a site may be from a road and still snap to it. ~260 m. */
export const SNAP_MAX_UNITS = 120

/** ESTIMATE: straight-line legs are this much longer when driven. */
export const DETOUR_FACTOR = 1.3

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
  /**
   * Roads run near the point but all of them are closed (enemy ground, road blocks), so
   * there is no route rather than a straight-line guess.
   */
  closedIn: boolean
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

/**
 * Points the user dragged one leg's road through, in order. The leg is the drive from
 * site `from` to site `to` (router point ids); the way back is not affected.
 */
export interface RouteVia {
  from: string
  to: string
  points: Array<[number, number]>
}

/** A ship as the router needs it. */
export interface ShipSpeed {
  /** Speed on water in m/s. */
  speed: number
}

/** A train as the router needs it. */
export interface TrainSpeed {
  /** Speed on rail in m/s. */
  speed: number
  /** Seconds at each station to load or unload. */
  stationSec: number
}

/** The user's rail network, and which of it is closed or on enemy ground. */
export interface RailRoutes {
  network: RailNetwork
  /** Rail vertices trains may not use (blocked points, enemy ground in safe mode). */
  blocked?: (v: number) => boolean
  /** Rail vertices on enemy-held ground, flagged when a route uses them. */
  danger?: (v: number) => boolean
  /** Edge flag marking a length that is an estimate (straight links). */
  approxFlag: number
}

export type TransferModeName = 'sea' | 'rail'

/** One trip between two points, possibly truck - ship - truck. */
export interface Journey {
  /** Truck seconds for one traversal, both land parts together. Infinity = no route. */
  landSec: number
  /** Ship seconds for one traversal including loading and unloading; 0 without a ship. */
  seaSec: number
  /** Loading plus unloading seconds, part of seaSec or railSec. */
  portSec: number
  /** Train seconds for one traversal including the stations; 0 without a train. */
  railSec: number
  via: { from: string; to: string; mode: TransferModeName } | null
  /** A land part is a straight-line guess because road data is missing. */
  approximate: boolean
  /** The sailed part passes enemy-held coast. */
  enemyCoast: boolean
  /** The rail part runs over enemy-held ground. */
  enemyGround: boolean
  /** The rail part uses a straight link, so its time is an estimate. */
  railApproximate: boolean
}

export interface JourneySegment {
  mode: 'land' | TransferModeName
  path: Array<[number, number]>
  metres: number
}

/** A carrier network between terminals (ports for ships), as `journey` searches it. */
interface TransferMode {
  terminals: ReadonlyArray<string>
  /** Carrier speed in m/s. */
  speed: number
  /** Seconds at each terminal; absent: each terminal's own transfer time. */
  handlingSec?: number
  route: (from: string, to: string) => CarrierRoute | null
}

interface TransferChoice {
  from: string
  to: string
  /** Truck seconds to the first terminal and from the second. */
  landSec: number
  /** Carrier seconds including handling at both terminals. */
  transferSec: number
  handlingSec: number
  route: CarrierRoute
  approximate: boolean
}

/** A carrier's way between two terminals. */
interface CarrierRoute {
  points: Array<[number, number]>
  metres: number
  /** Passes enemy coast (ships) or enemy ground (trains). */
  enemyCoast: boolean
  /** Part of the length is an estimate (a straight rail link). */
  approximate?: boolean
}

export function travelSeconds(cost: TravelCost, speed: SpeedProfile): number {
  if (!Number.isFinite(cost.roadCost)) return Infinity
  return cost.roadCost / speed.road + cost.offRoadMetres / speed.offRoad
}

export class Router {
  private nodes = new Map<string, Node>()
  private searches = new Map<number, ShortestPaths>()
  private seaSearches = new Map<number, ShortestPaths>()
  private seaRoutes = new Map<string, CarrierRoute | null>()
  private costs = new Map<string, TravelCost>()
  private ports: Array<string> = []
  /** Water near a port, open to ships even when closed otherwise. */
  private approach = new Set<number>()
  private cells: SeaCells | null = null
  private journeys = new Map<SpeedProfile, Map<string, Journey>>()
  private rail: RailRoutes | null = null
  private stations: Array<string> = []
  private stationVertex = new Map<string, number>()
  private railSearches = new Map<number, ShortestPaths>()
  private railRoutes = new Map<string, CarrierRoute | null>()
  /** Router point ids of each leg's via points, keyed `from|to`. */
  private vias = new Map<string, Array<string>>()
  /** Points that are not ports, snapped to open water for ships that sail themselves. */
  private shores = new Map<string, { vertex: number; metres: number }>()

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

  /**
   * Register a point. A boolean `opts` is `ignoreBlocked`, for older callers.
   *
   * - `ignoreBlocked`: the point may sit on blocked ground (a start point).
   * - `anchor`: the point is the run's destination or start. It snaps to the main road
   *   network rather than a stray road fragment when both are in range, and it keeps a
   *   straight-line estimate even when every road around it is closed.
   * - `snap`: the point moves onto the road it snaps to (a via point).
   */
  add(
    id: string,
    x: number,
    y: number,
    opts:
      | boolean
      | { ignoreBlocked?: boolean; anchor?: boolean; snap?: boolean } = {},
  ): void {
    if (this.nodes.has(id)) return
    const {
      ignoreBlocked = false,
      anchor = false,
      snap = false,
    } = typeof opts === 'boolean' ? { ignoreBlocked: opts } : opts
    let vertex = -1
    let connectorMetres = 0
    let closedIn = false
    const graph = this.graph
    if (graph) {
      const blocked = ignoreBlocked ? undefined : this.blocked
      const open = blocked ? (v: number) => !blocked(v) : undefined
      vertex = nearestVertex(graph, x, y, SNAP_MAX_UNITS, open)
      if (anchor && vertex !== -1) {
        // A stray fragment of traced road near the point would cut it off from everything.
        const comp = components(graph)
        const best = largestComponentNear(
          graph,
          comp,
          x,
          y,
          SNAP_MAX_UNITS,
          open,
        )
        if (best !== -1 && comp.id[vertex] !== best) {
          const main = nearestVertex(
            graph,
            x,
            y,
            SNAP_MAX_UNITS,
            (v) => comp.id[v] === best && (!open || open(v)),
          )
          // Never hop across water to a bigger network: an island keeps its own roads.
          const wet =
            main !== -1 && this.cells
              ? waterAlong(this.cells, [x, y], [graph.xs[main], graph.ys[main]])
              : 0
          if (main !== -1 && wet <= MAX_WATER_CROSSING_UNITS) vertex = main
        }
      }
      if (vertex !== -1 && snap) {
        x = graph.xs[vertex]
        y = graph.ys[vertex]
      } else if (vertex !== -1) {
        connectorMetres =
          Math.hypot(graph.xs[vertex] - x, graph.ys[vertex] - y) *
          METRES_PER_UNIT
      } else if (blocked && !anchor) {
        closedIn = nearestVertex(graph, x, y, SNAP_MAX_UNITS) !== -1
      }
    }
    this.nodes.set(id, {
      x,
      y,
      vertex,
      connectorMetres,
      closedIn,
      seaVertex: -1,
      seaConnectorMetres: 0,
      transferSec: 0,
    })
  }

  /**
   * Sends the drive between two points through the user's via points. Replaces earlier
   * vias. Each via snaps to the nearest open road, like a destination does.
   */
  setVias(vias: ReadonlyArray<RouteVia>): void {
    this.vias.clear()
    for (const via of vias) {
      if (via.points.length === 0 || via.from === via.to) continue
      const key = `${via.from}|${via.to}`
      const ids = via.points.map(([x, y], i) => {
        const id = `~via:${key}:${i}:${x},${y}`
        this.add(id, x, y, { anchor: true, snap: true })
        return id
      })
      this.vias.set(key, ids)
    }
    this.costs.clear()
    this.journeys.clear()
  }

  /** Where the via points of a leg ended up on the road; empty when it has none. */
  viaPoints(fromId: string, toId: string): Array<[number, number]> {
    return (this.vias.get(`${fromId}|${toId}`) ?? []).map((id) => {
      const n = this.node(id)
      return [n.x, n.y]
    })
  }

  /** The points a drive passes through: its ends, and any via points between. */
  private stops(fromId: string, toId: string): Array<string> {
    const vias = this.vias.get(`${fromId}|${toId}`)
    return vias ? [fromId, ...vias, toId] : [fromId, toId]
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
    this.shores.clear()
    this.journeys.clear()
  }

  /** Sets the rail network trains run on; stations are then marked with `addStation`. */
  setRail(rail: RailRoutes | null): void {
    this.rail = rail
    this.stations = []
    this.stationVertex.clear()
    this.railSearches.clear()
    this.railRoutes.clear()
    this.journeys.clear()
  }

  get hasRail(): boolean {
    return this.rail !== null && this.rail.network.stationVertex.size >= 2
  }

  /** Marks a point added with `add` as a rail station. Ignored when no link reaches it. */
  addStation(id: string): void {
    const v = this.rail?.network.stationVertex.get(id)
    if (v === undefined || this.stationVertex.has(id)) return
    this.node(id)
    this.stationVertex.set(id, v)
    this.stations.push(id)
    this.journeys.clear()
  }

  isStation(id: string): boolean {
    return this.stationVertex.has(id)
  }

  has(id: string): boolean {
    return this.nodes.has(id)
  }

  /** Whether a ship sailing itself can leave from or arrive at the point. */
  onWater(id: string): boolean {
    return this.seaEnd(id) !== null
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
    const stops = this.stops(fromId, toId)
    if (stops.length === 2) return this.directCost(fromId, toId)
    const key = `${fromId}|${toId}`
    const cached = this.costs.get(key)
    if (cached) return cached
    const cost: TravelCost = {
      roadCost: 0,
      offRoadMetres: 0,
      approximate: false,
    }
    for (let i = 1; i < stops.length; i++) {
      const part = this.directCost(stops[i - 1], stops[i])
      cost.roadCost += part.roadCost
      cost.offRoadMetres += part.offRoadMetres
      cost.approximate ||= part.approximate
    }
    this.costs.set(key, cost)
    return cost
  }

  private directCost(fromId: string, toId: string): TravelCost {
    if (fromId === toId) {
      return { roadCost: 0, offRoadMetres: 0, approximate: false }
    }
    const key = `${fromId}>${toId}`
    const cached = this.costs.get(key)
    if (cached) return cached
    const a = this.node(fromId)
    const b = this.node(toId)
    const straight = Math.hypot(a.x - b.x, a.y - b.y) * METRES_PER_UNIT
    let cost: TravelCost
    if (a.closedIn || b.closedIn) {
      cost = { roadCost: Infinity, offRoadMetres: 0, approximate: false }
    } else if (!this.graph || a.vertex === -1 || b.vertex === -1) {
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
    const stops = this.stops(fromId, toId)
    if (stops.length === 2) return this.directPath(fromId, toId)
    const out: RoadPath = { points: [], metres: 0, bridges: [] }
    for (let i = 1; i < stops.length; i++) {
      const part = this.directPath(stops[i - 1], stops[i])
      const last = out.points.at(-1)
      const first = part.points[0] as [number, number] | undefined
      const same = last && first && last[0] === first[0] && last[1] === first[1]
      out.points.push(...(same ? part.points.slice(1) : part.points))
      out.metres += part.metres
      out.bridges.push(...part.bridges)
    }
    return out
  }

  private directPath(fromId: string, toId: string): RoadPath {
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

  /**
   * Where a point meets the water: a port's own water, else the nearest water within
   * SEA_SNAP_UNITS that ships may enter. Null without a sea graph or water in reach.
   */
  private seaEnd(id: string): { vertex: number; metres: number } | null {
    const sea = this.sea
    if (!sea) return null
    const n = this.node(id)
    if (n.seaVertex !== -1) {
      return { vertex: n.seaVertex, metres: n.seaConnectorMetres }
    }
    let shore = this.shores.get(id)
    if (!shore) {
      // Only open water: closed water near a port is open to that port alone.
      const closed = sea.blocked
      const v = nearestVertex(
        sea.graph,
        n.x,
        n.y,
        SEA_SNAP_UNITS,
        closed && ((w) => !closed(w) || this.approach.has(w)),
      )
      shore = {
        vertex: v,
        metres:
          v === -1
            ? 0
            : Math.hypot(sea.graph.xs[v] - n.x, sea.graph.ys[v] - n.y) *
              METRES_PER_UNIT,
      }
      this.shores.set(id, shore)
    }
    return shore.vertex === -1 ? null : shore
  }

  /**
   * The water a ship sails between two points under its own power (a ship being
   * delivered), straightened where the grid allows; null when either point is not on
   * navigable water or no water joins them. Ports use their own water; any other point
   * snaps to open water within about 320 m.
   */
  sail(fromId: string, toId: string): CarrierRoute | null {
    if (fromId === toId) {
      const n = this.node(fromId)
      return { points: [[n.x, n.y]], metres: 0, enemyCoast: false }
    }
    return this.seaRoute(fromId, toId)
  }

  /** The water between two ports (or shores), straightened where the grid allows; null = none. */
  private seaRoute(fromPort: string, toPort: string): CarrierRoute | null {
    const key = `${fromPort}|${toPort}`
    const hit = this.seaRoutes.get(key)
    if (hit !== undefined) return hit
    const sea = this.sea
    const ea = this.seaEnd(fromPort)
    const eb = this.seaEnd(toPort)
    if (!sea || !ea || !eb) {
      this.seaRoutes.set(key, null)
      return null
    }
    const g = sea.graph
    const a = this.node(fromPort)
    const b = this.node(toPort)
    const found = pathTo(g, this.seaSearch(ea.vertex), eb.vertex)
    let route: CarrierRoute | null = null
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
          ea.metres +
          eb.metres,
        enemyCoast:
          danger !== undefined &&
          found.vertices.some((v) => danger(v) && !this.approach.has(v)),
      }
    }
    this.seaRoutes.set(key, route)
    return route
  }

  /** The track between two stations; null = no usable track joins them. */
  private railRoute(
    fromStation: string,
    toStation: string,
  ): CarrierRoute | null {
    const key = fromStation + '|' + toStation
    const hit = this.railRoutes.get(key)
    if (hit !== undefined) return hit
    const rail = this.rail!
    const g = rail.network.graph
    const a = this.stationVertex.get(fromStation)!
    const b = this.stationVertex.get(toStation)!
    let search = this.railSearches.get(a)
    if (!search) {
      // Rail edges have tier 0 (factor 1), so seconds at 1 m/s are metres.
      search = shortestPaths(g, a, {
        speed: { road: 1, offRoad: 1 },
        blocked: rail.blocked,
      })
      this.railSearches.set(a, search)
    }
    let route: CarrierRoute | null = null
    const found = pathTo(g, search, b)
    if (found) {
      let approximate = false
      for (let k = 1; k < found.vertices.length; k++) {
        const u = found.vertices[k - 1]
        const v = found.vertices[k]
        for (let i = g.adjStart[u]; i < g.adjStart[u + 1]; i++) {
          if (g.adj[i] !== v) continue
          if (g.adjFlags[i] & rail.approxFlag) approximate = true
          break
        }
      }
      const danger = rail.danger
      route = {
        points: found.vertices.map((v): [number, number] => [g.xs[v], g.ys[v]]),
        metres: search.time[b],
        enemyCoast:
          danger !== undefined && found.vertices.some((v) => danger(v)),
        approximate,
      }
    }
    this.railRoutes.set(key, route)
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
    train: TrainSpeed | null = null,
  ): Journey {
    let cache = this.journeys.get(speed)
    if (!cache) {
      cache = new Map()
      this.journeys.set(speed, cache)
    }
    const trainKey = train ? `${train.speed}/${train.stationSec}` : 'road'
    const key = `${fromId}|${toId}|${ship ? ship.speed : 'land'}|${trainKey}`
    const hit = cache.get(key)
    if (hit) return hit
    const direct = this.cost(fromId, toId)
    let best: Journey = {
      landSec: travelSeconds(direct, speed),
      seaSec: 0,
      portSec: 0,
      railSec: 0,
      via: null,
      approximate: direct.approximate,
      enemyCoast: false,
      enemyGround: false,
      railApproximate: false,
    }
    // A leg the user dragged onto other roads stays on those roads.
    const chosen = this.vias.has(`${fromId}|${toId}`)
    if (ship && this.sea && fromId !== toId && !chosen) {
      const found = this.viaTerminals(fromId, toId, speed, best.landSec, {
        terminals: this.ports,
        speed: ship.speed,
        route: (a, b) => this.seaRoute(a, b),
      })
      if (found) {
        best = {
          ...best,
          landSec: found.landSec,
          seaSec: found.transferSec,
          portSec: found.handlingSec,
          via: { from: found.from, to: found.to, mode: 'sea' },
          approximate: found.approximate,
          enemyCoast: found.route.enemyCoast,
        }
      }
    }
    if (train && this.rail && fromId !== toId && !chosen) {
      const total = best.landSec + best.seaSec
      const found = this.viaTerminals(fromId, toId, speed, total, {
        terminals: this.stations,
        speed: train.speed,
        handlingSec: train.stationSec,
        route: (a, b) => this.railRoute(a, b),
      })
      if (found) {
        best = {
          landSec: found.landSec,
          seaSec: 0,
          portSec: found.handlingSec,
          railSec: found.transferSec,
          via: { from: found.from, to: found.to, mode: 'rail' },
          approximate: found.approximate,
          enemyCoast: false,
          enemyGround: found.route.enemyCoast,
          railApproximate: found.route.approximate === true,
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
        const handlingSec =
          mode.handlingSec !== undefined
            ? 2 * mode.handlingSec
            : n1.transferSec + n2.transferSec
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
    train: TrainSpeed | null = null,
  ): {
    points: Array<[number, number]>
    metres: number
    segments: Array<JourneySegment>
    via: Journey['via']
    bridges: Array<Bridge>
  } {
    const j = this.journey(fromId, toId, speed, ship, train)
    if (!j.via) {
      const p = this.path(fromId, toId)
      return {
        ...p,
        segments: [{ mode: 'land', path: p.points, metres: p.metres }],
        via: null,
      }
    }
    const carried =
      j.via.mode === 'rail'
        ? this.railRoute(j.via.from, j.via.to)!
        : this.seaRoute(j.via.from, j.via.to)!
    const first = this.path(fromId, j.via.from)
    const last = this.path(j.via.to, toId)
    const segments: Array<JourneySegment> = [
      { mode: 'land', path: first.points, metres: first.metres },
      { mode: j.via.mode, path: carried.points, metres: carried.metres },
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
