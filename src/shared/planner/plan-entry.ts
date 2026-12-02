// One call that turns "deliver X to this site" into a plan: expands requirements, decides
// whether pulling from stockpiles beats crafting, applies territory control and routes.
// Pure given its inputs; the client runs it in a Web Worker.

import { isControlPoint } from '../icon-catalog'
import { railStations } from '../rail'
import { findBridges, resolveBlocks } from './bridges'
import {
  blockedMask,
  blockedPointMask,
  groundOwner,
  nearestControlPoints,
  seaDangerMask,
} from './control'
import { isResourceType, planRun, portKind } from './plan-run'
import { RAIL_APPROX, buildRailGraph } from './rail-graph'
import { expandRequirements } from './requirements'
import {
  collapseUnusedRail,
  collapseUnusedShips,
  rankOptions,
  recommend,
  routeChoices,
  toRouteOption,
} from './route-options'
import { Router } from './router'
import { SEA_CELL } from './sea-grid'
import { runSelfDelivery } from './self-delivery'
import { pickTrain } from './trains'
import { pickShip, shipOptions } from './vessels'
import type { BridgeIndex } from './bridges'
import type { BlockedPoint, ControlPoint } from './control'
import type { LogiPlan, PlanSite, Transport } from './plan-run'
import type { RecipeData } from './recipe-types'
import type { Faction, PickupSource, RunGoal } from './requirements'
import type { RoadGraph } from './road-graph'
import type {
  Recommendation,
  RouteChoice,
  RouteOption,
  UnsafeInfo,
} from './route-options'
import type { RailLink } from '../rail'
import type { RailRoutes, RouteVia, SeaNetwork } from './router'
import type { SelfDelivery } from './self-delivery'
import type { Train } from './trains'
import type { GatherMethod } from './timing'
import type { Vessel } from './vessels'

export interface PlanOptions {
  gatherMethod: GatherMethod
  allowMines: boolean
  allowMpf: boolean
  /** Sail between ports when that is quicker or the only way. Default on. */
  allowSea?: boolean
  /** The ship to sail; the default ship when absent or unknown. */
  shipName?: string
  /** Ride trains on the user's rail links when quicker. Default on. */
  allowRail?: boolean
  /** Flatbed cars the train pulls; the default count when absent. */
  trainCars?: number
  /**
   * Vehicle runs: once the vehicle exists it drives itself, carrying the cargo, and the
   * truck stays behind. Ships always sail themselves. Default off.
   */
  selfDeliver?: boolean
  /**
   * Route options: 'auto' compares them unless the run is large, 'force' always does,
   * 'off' never does. Default 'auto'.
   */
  compare?: 'auto' | 'force' | 'off'
  safeRoutesOnly: boolean
  craftFromScratch: boolean
  /**
   * Only move goods that already exist (stockpiles, goods on hand): no gathering and no
   * production. Anything the stock cannot cover is reported as missing.
   */
  stockOnly?: boolean
  /** The goods are needed within this many real seconds; the plan reports whether it fits. */
  deadlineSec?: number | null
  locked: Array<string>
}

/** Whether a plan fits the requested deadline, in real time including production waits. */
export interface PlanDeadline {
  limitSec: number
  met: boolean
  elapsedSec: number
  /** How far past the limit the plan runs; 0 when met. */
  overBySec: number
  /** Items the plan has to gather or produce, i.e. what is not available from stock. */
  productionItems: Array<string>
}

export interface PlanRequest {
  goal: RunGoal
  destinationId: string
  start: { wx: number; wy: number } | null
  faction: Faction
  transportName: string
  options: PlanOptions
  /** Every structure on the map plus every pinned site. */
  sites: Array<PlanSite>
  blockedPoints: Array<BlockedPoint>
  /** The user's rail links in this war; stations are pinned sites in `sites`. */
  railLinks?: Array<RailLink>
  /** Stock on offer, already filtered by age and faction. */
  pickups: Array<PickupSource>
  /** Goods already in the truck from completed steps of a run being re-planned. */
  onHand: Array<PickupSource>
  /** Labels of stockpiles that are getting old, to warn about when used. */
  agingStockpiles: Array<string>
  /** Legs the user dragged onto other roads. */
  vias?: Array<RouteVia>
  /** Task id to site id: keep the sites the run already uses (a reroute). */
  keepSites?: Record<string, string>
}

export interface PlanResponse extends LogiPlan {
  usedStockpiles: boolean
  transport: Transport
  /** The ship legs may sail on; null when ships are off or unavailable. */
  ship?: Vessel | null
  /** The train legs may ride; null when rail is off or there are no usable links. */
  train?: Train | null
  /** How the delivered vehicle moves itself once it exists; null or absent when it does not. */
  selfDelivery?: SelfDelivery | null
  /** True when the plan was routed on real roads rather than straight lines. */
  hasRoads: boolean
  /** Null when no deadline was requested. Absent on runs saved before deadlines existed. */
  deadline?: PlanDeadline | null
  /**
   * 'done': `options` holds every route option, the current one included. 'deferred':
   * the run is large, so options are compared only on request. 'off': not asked for.
   * Absent on runs saved before route options.
   */
  comparison?: 'done' | 'deferred' | 'off'
  options?: Array<RouteOption>
  recommendation?: Recommendation | null
  /** Safe mode left no complete plan: what allowing enemy ground would give. */
  unsafeInfo?: UnsafeInfo | null
}

/** Route options are compared automatically only for runs smaller than this. */
const COMPARE_MAX_STEPS = 12
const COMPARE_MAX_MS = 1500

const PRODUCTION_ACTIONS: ReadonlyArray<string> = [
  'gather',
  'produce',
  'start',
  'collect',
]

function productionItems(plan: LogiPlan): Array<string> {
  return [
    ...new Set(
      plan.steps
        .filter((s) => PRODUCTION_ACTIONS.includes(s.action))
        .map((s) => s.item),
    ),
  ]
}

/** ESTIMATE: a flatbed hauls one shipping container of 60 crates. */
const FLATBED_CONTAINER_SLOTS = 60

export function transportOptions(
  data: RecipeData,
  faction: Faction,
): Array<Transport> {
  const out: Array<Transport> = []
  for (const v of data.vehicles) {
    if (v.faction !== 'BOTH' && v.faction !== faction) continue
    if (!v.speed || !v.offSpeed) continue
    const isTruck = v.type === 'Truck' && (v.slots ?? 0) >= 15
    const isFlatbed = v.type === 'Flatbed Truck'
    if (!isTruck && !isFlatbed) continue
    out.push({
      name: isFlatbed ? `${v.name} + container` : v.name,
      speed: { road: v.speed, offRoad: v.offSpeed },
      slots: isFlatbed ? FLATBED_CONTAINER_SLOTS : (v.slots ?? 15),
    })
  }
  // Plain trucks first: they are what a run normally starts with.
  return out.sort((a, b) => a.slots - b.slots || a.name.localeCompare(b.name))
}

/** Fallback when the vehicle data has no usable truck. */
const DEFAULT_TRANSPORT: Transport = {
  name: 'Truck',
  speed: { road: 17.32, offRoad: 3.46 },
  slots: 15,
}

export interface PlannerCache {
  graph: RoadGraph | null
  /** Bridges in `graph`, for destroyed-bridge marks and leg descriptions. */
  bridges: BridgeIndex | null
  /** Navigable water for ships; null disables sea legs. */
  seaGraph: RoadGraph | null
  /** Nearest control point per road vertex, valid for `controlKey`. */
  nearest: Int32Array | null
  /** Nearest control point per sea vertex, valid for `controlKey`. */
  seaNearest: Int32Array | null
  controlKey: string
  /** Grid cell of the sea graph, for straightening sea paths; null leaves them as found. */
  seaCell: number | null
}

export function createPlannerCache(
  graph: RoadGraph | null,
  seaGraph: RoadGraph | null = null,
  seaCell: number | null = SEA_CELL,
): PlannerCache {
  return {
    graph,
    bridges: graph ? findBridges(graph) : null,
    seaGraph,
    nearest: null,
    seaNearest: null,
    controlKey: '',
    seaCell,
  }
}

export function planRequest(
  data: RecipeData,
  cache: PlannerCache,
  req: PlanRequest,
): PlanResponse {
  const { graph } = cache
  const transport =
    transportOptions(data, req.faction).find(
      (t) => t.name === req.transportName,
    ) ??
    transportOptions(data, req.faction).at(0) ??
    DEFAULT_TRANSPORT

  const control: Array<ControlPoint> = req.sites
    .filter((s) => s.iconType !== null && isControlPoint(s.iconType))
    .map((s) => ({ x: s.wx, y: s.wy, team: s.team }))
  // Resource fields are always reported neutral: who holds the ground decides if a run
  // may gather there.
  const sites: Array<PlanSite> = req.sites.map((s) =>
    s.iconType !== null && s.team === 'NONE' && isResourceType(s.iconType)
      ? { ...s, groundTeam: groundOwner(control, s.wx, s.wy) }
      : s,
  )
  // Control points never move within a war, so the expensive part is reused.
  const key = control
    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(';')
  if (cache.controlKey !== key) {
    cache.nearest = null
    cache.seaNearest = null
    cache.controlKey = key
  }
  // Destroyed bridges cut their own edges; everything else is a circle.
  const blocks = resolveBlocks(cache.bridges, req.blockedPoints)
  const roads = { blockedEdge: blocks.edgeMask, bridges: cache.bridges }
  const roadsBlocked = (safe: boolean) => {
    if (!graph) return undefined
    cache.nearest ??= nearestControlPoints(graph, control)
    const mask = blockedMask(
      graph,
      cache.nearest,
      control,
      req.faction,
      safe,
      blocks.points,
    )
    return (v: number) => mask[v] === 1
  }
  const seaNetwork = (safe: boolean): SeaNetwork | null => {
    const g = cache.seaGraph
    if (!g || !graph) return null
    cache.seaNearest ??= nearestControlPoints(g, control)
    const danger = seaDangerMask(g, cache.seaNearest, control, req.faction)
    const closed = blockedPointMask(g, blocks.points)
    if (safe) for (let v = 0; v < g.vertexCount; v++) closed[v] |= danger[v]
    return {
      graph: g,
      cell: cache.seaCell ?? undefined,
      blocked: (v) => closed[v] === 1,
      danger: (v) => danger[v] === 1,
    }
  }
  // The user's rail links: small, so built for every request.
  const stations = railStations(req.sites.filter((s) => s.iconType === null))
  const railNetwork =
    stations.length >= 2 && (req.railLinks?.length ?? 0) > 0
      ? buildRailGraph(
          stations.map((s) => ({ id: s.id, wx: s.wx, wy: s.wy })),
          req.railLinks!,
        )
      : null
  const railRoutes = (safeMode: boolean): RailRoutes | null => {
    if (!railNetwork) return null
    const g = railNetwork.graph
    const nearest = nearestControlPoints(g, control)
    const enemy = blockedMask(g, nearest, control, req.faction, true, [])
    const closed = blockedPointMask(g, blocks.points)
    if (safeMode) for (let v = 0; v < g.vertexCount; v++) closed[v] |= enemy[v]
    return {
      network: railNetwork,
      blocked: (v) => closed[v] === 1,
      danger: (v) => enemy[v] === 1,
      approxFlag: RAIL_APPROX,
    }
  }

  const safe = req.options.safeRoutesOnly
  const blocked = roadsBlocked(safe)
  const sea = seaNetwork(safe)
  // One router for every option: road searches are the expensive part and are shared.
  const router = new Router(graph, blocked, sea, roads)
  router.setRail(railRoutes(safe))
  router.setVias(req.vias ?? [])

  const pinnedCapabilities = new Set(
    req.sites.flatMap((s) => (s.iconType === null ? s.capabilities : [])),
  )
  const drivenVehicle = (() => {
    if (req.goal.kind !== 'vehicle') return null
    const name = req.goal.vehicle
    return data.vehicles.find((x) => x.name === name) ?? null
  })()
  const drivenSpeed =
    drivenVehicle?.speed && drivenVehicle.offSpeed
      ? { road: drivenVehicle.speed, offRoad: drivenVehicle.offSpeed }
      : null
  const selfDelivery = runSelfDelivery(
    drivenVehicle,
    req.options.selfDeliver === true,
  )
  // A ship with no hold cannot take supplies along: plan the ship alone and say so.
  const holdless =
    selfDelivery?.mode === 'sail' &&
    selfDelivery.slots === 0 &&
    req.goal.kind === 'vehicle' &&
    (req.goal.cargo ?? []).some((c) => c.crates > 0)
  const goal: RunGoal =
    holdless && req.goal.kind === 'vehicle'
      ? { kind: 'vehicle', vehicle: req.goal.vehicle }
      : req.goal

  const chosenShip = pickShip(data, req.faction, req.options.shipName)
  const ship = req.options.allowSea === false || !sea ? null : chosenShip
  const chosenTrain = router.hasRail
    ? pickTrain(data, req.faction, req.options.trainCars)
    : null
  const train = req.options.allowRail === false ? null : chosenTrain

  const started = Date.now()
  const run = (
    pickups: ReadonlyArray<PickupSource>,
    with_: {
      transport: Transport
      ship: Vessel | null
      train: Train | null
      router: Router
    } = {
      transport,
      ship,
      train,
      router,
    },
  ): LogiPlan =>
    planRun({
      graph,
      sea,
      ship: with_.ship,
      train: with_.train,
      blocked,
      router: with_.router,
      sites,
      destinationId: req.destinationId,
      start: req.start,
      faction: req.faction,
      transport: with_.transport,
      drivenSpeed,
      drivenVehicle,
      selfDelivery,
      keepSites: req.keepSites,
      requirements: expandRequirements(data, goal, {
        faction: req.faction,
        gatherMethod: req.options.gatherMethod,
        allowMines: req.options.allowMines,
        allowMpf: req.options.allowMpf,
        locked: new Set(req.options.locked),
        pinnedCapabilities,
        // What is already on hand is always used, whatever the stockpile choice.
        pickups: [...req.onHand, ...pickups],
      }),
    })

  const stockOnly = req.options.stockOnly === true
  const deadlineSec = req.options.deadlineSec ?? null
  const crafted = run([])
  let plan = crafted
  let usedStockpiles = false
  let stocked: LogiPlan | null = null
  let stockedUsed = false
  const withAgingWarning = (p: LogiPlan): LogiPlan => {
    const labels = new Set(
      p.steps.filter((s) => s.action === 'pickup').map((s) => s.siteLabel),
    )
    const old = req.agingStockpiles.filter((l) =>
      [...labels].some((label) => l.startsWith(label)),
    )
    return old.length > 0
      ? {
          ...p,
          warnings: [
            ...p.warnings,
            `Stock was imported a while ago and may have changed: ${old.join(', ')}.`,
          ],
        }
      : p
  }
  const ordered = (): Array<PickupSource> => {
    const destination = req.sites.find((s) => s.id === req.destinationId)
    const siteById = new Map(req.sites.map((s) => [s.id, s]))
    // Nearest stock to the drop is offered first when several stockpiles hold an item.
    return [...req.pickups]
      .filter((p) => siteById.has(p.siteId) && p.siteId !== req.destinationId)
      .sort((a, b) => {
        if (!destination) return 0
        const da = siteById.get(a.siteId)!
        const db = siteById.get(b.siteId)!
        return (
          Math.hypot(da.wx - destination.wx, da.wy - destination.wy) -
          Math.hypot(db.wx - destination.wx, db.wy - destination.wy)
        )
      })
  }
  if ((stockOnly || !req.options.craftFromScratch) && req.pickups.length > 0) {
    stocked = run(ordered())
    const onHandIds = new Set(req.onHand.map((p) => p.siteId))
    stockedUsed = stocked.steps.some(
      (s) => s.action === 'pickup' && !onHandIds.has(s.siteId ?? ''),
    )
    // Stock wins when it finishes a plan crafting cannot, or when it is faster.
    const better =
      stockedUsed &&
      stocked.ok &&
      ((stocked.complete && !crafted.complete) ||
        (stocked.complete === crafted.complete &&
          stocked.totals.activeSec < crafted.totals.activeSec))
    if (better) {
      plan = withAgingWarning(stocked)
      usedStockpiles = true
    }
  }

  const meetsDeadline = (p: LogiPlan) =>
    deadlineSec !== null &&
    p.ok &&
    p.complete &&
    p.totals.elapsedSec <= deadlineSec

  if (stockOnly) {
    // Never gather or produce: whatever stock cannot cover is reported, not planned.
    if (stocked) {
      plan = withAgingWarning(stocked)
      usedStockpiles = stockedUsed
    }
    const shortfall = productionItems(plan)
    if (shortfall.length > 0) {
      plan = {
        ...plan,
        complete: false,
        missing: [
          ...plan.missing,
          `Not enough stock on hand for: ${shortfall.join(', ')}. Stock only mode does not gather or produce.`,
        ],
      }
    }
  } else if (
    deadlineSec !== null &&
    stocked &&
    stockedUsed &&
    !meetsDeadline(plan) &&
    meetsDeadline(stocked)
  ) {
    // Crafting is too slow for the deadline but stock is not: take the stock.
    plan = withAgingWarning(stocked)
    usedStockpiles = true
  }

  const deadline: PlanDeadline | null =
    deadlineSec === null
      ? null
      : {
          limitSec: deadlineSec,
          met: meetsDeadline(plan),
          elapsedSec: plan.totals.elapsedSec,
          overBySec: Math.max(0, plan.totals.elapsedSec - deadlineSec),
          productionItems: productionItems(plan),
        }

  if (holdless) {
    plan = {
      ...plan,
      complete: false,
      missing: [
        ...plan.missing,
        `${selfDelivery.vehicle} has no cargo hold, so it cannot carry the supplies. Deliver them on a separate run.`,
      ],
    }
  }

  if (plan.noLandRoute && !ship) {
    // No land route and no ship routing available: point at the nearest friendly port.
    const destination = req.sites.find((s) => s.id === req.destinationId)
    const ports = req.sites.filter((s) => portKind(s, req.faction) !== null)
    if (destination && ports.length > 0) {
      const nearest = ports.reduce((a, b) =>
        Math.hypot(a.wx - destination.wx, a.wy - destination.wy) <=
        Math.hypot(b.wx - destination.wx, b.wy - destination.wy)
          ? a
          : b,
      )
      plan = {
        ...plan,
        missing: [
          ...plan.missing,
          `No land route, and ships are off or unavailable. Nearest friendly port: ${nearest.label}.`,
        ],
      }
    }
  }

  // --- Route options -------------------------------------------------------
  // Every option moves the same stock as the chosen plan, so only the route differs.
  const pickupsUsed = usedStockpiles || (stockOnly && stocked) ? ordered() : []
  const compare = req.options.compare ?? 'auto'
  const large =
    plan.steps.length > COMPARE_MAX_STEPS ||
    Date.now() - started > COMPARE_MAX_MS
  let comparison: PlanResponse['comparison'] = 'off'
  let options: Array<RouteOption> | undefined
  let recommendation: Recommendation | null = null
  if (compare === 'force' || (compare === 'auto' && !large)) {
    comparison = 'done'
    const current: RouteChoice = {
      transportName: transport.name,
      shipName: ship?.name ?? null,
      rail: train !== null,
    }
    const transports = transportOptions(data, req.faction)
    const ships = shipOptions(data, req.faction)
    options = [toRouteOption(current, plan, deadlineSec, true)]
    for (const choice of routeChoices({
      current,
      transports,
      ships,
      seaAvailable: sea !== null,
      shipMatters: plan.legs.some((l) => l.sea) || req.goal.kind === 'vehicle',
      railAvailable: chosenTrain !== null,
    })) {
      const t = transports.find((x) => x.name === choice.transportName)
      if (!t) continue
      const s = ships.find((x) => x.name === choice.shipName) ?? null
      const p = run(pickupsUsed, {
        transport: t,
        ship: s,
        train: choice.rail ? chosenTrain : null,
        router,
      })
      options.push(toRouteOption(choice, p, deadlineSec, false))
    }
    options = collapseUnusedRail(collapseUnusedShips(options))
    options = rankOptions(options).concat(options.filter((o) => !o.ok))
    recommendation = recommend(options)
  } else if (compare === 'auto') {
    comparison = 'deferred'
  }

  // Safe mode found nothing complete: say what allowing enemy ground would give.
  let unsafeInfo: UnsafeInfo | null = null
  if (safe && (!plan.ok || !plan.complete) && plan.noLandRoute) {
    const open = new Router(
      graph,
      roadsBlocked(false),
      seaNetwork(false),
      roads,
    )
    open.setRail(railRoutes(false))
    open.setVias(req.vias ?? [])
    const p = run(pickupsUsed, { transport, ship, train, router: open })
    if (p.ok && (p.complete || !plan.ok)) {
      unsafeInfo = {
        ok: p.ok,
        complete: p.complete,
        activeSec: p.totals.activeSec,
      }
    }
  }

  return {
    ...plan,
    usedStockpiles,
    transport,
    ship,
    train,
    selfDelivery,
    hasRoads: graph !== null,
    deadline,
    comparison,
    options,
    recommendation,
    unsafeInfo,
  }
}
