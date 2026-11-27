// One call that turns "deliver X to this site" into a plan: expands requirements, decides
// whether pulling from stockpiles beats crafting, applies territory control and routes.
// Pure given its inputs; the client runs it in a Web Worker.

import { isControlPoint } from '../icon-catalog'
import { blockedMask, nearestControlPoints } from './control'
import { planRun, SEAPORT_ICON } from './plan-run'
import { expandRequirements } from './requirements'
import type { BlockedPoint, ControlPoint } from './control'
import type { LogiPlan, PlanSite, SeaTransport, Transport } from './plan-run'
import type { RecipeData } from './recipe-types'
import type { Faction, PickupSource, RunGoal } from './requirements'
import type { RoadGraph } from './road-graph'
import type { GatherMethod } from './timing'

export interface PlanOptions {
  gatherMethod: GatherMethod
  allowMines: boolean
  allowMpf: boolean
  /** Sail between friendly seaports when that is quicker or the only way. Default on. */
  allowSea?: boolean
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
  /** Stock on offer, already filtered by age and faction. */
  pickups: Array<PickupSource>
  /** Goods already in the truck from completed steps of a run being re-planned. */
  onHand: Array<PickupSource>
  /** Labels of stockpiles that are getting old, to warn about when used. */
  agingStockpiles: Array<string>
}

export interface PlanResponse extends LogiPlan {
  usedStockpiles: boolean
  transport: Transport
  /** True when the plan was routed on real roads rather than straight lines. */
  hasRoads: boolean
  /** Null when no deadline was requested. Absent on runs saved before deadlines existed. */
  deadline?: PlanDeadline | null
}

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

/** ESTIMATE: the wiki gives no ship speeds; a freighter is slow, about 8 m/s. */
export const FREIGHTER_SPEED = 8
/** ESTIMATE: one shipping container of crates per freighter trip, like a flatbed. */
const FREIGHTER_SLOTS = 60
/** ESTIMATE: seconds to load or unload crates at a seaport. */
export const SEAPORT_TRANSFER_SEC = 180

/** The ship the planner sails between seaports, or null without a freighter in the data. */
export function seaTransportFor(
  data: RecipeData,
  graph: RoadGraph | null,
): SeaTransport | null {
  if (!graph) return null
  const freighter = data.vehicles.find((v) => v.type === 'Freighter')
  if (!freighter) return null
  return {
    name: freighter.name,
    graph,
    speed: FREIGHTER_SPEED,
    slots: FREIGHTER_SLOTS,
    transferSec: SEAPORT_TRANSFER_SEC,
  }
}

/** Fallback when the vehicle data has no usable truck. */
const DEFAULT_TRANSPORT: Transport = {
  name: 'Truck',
  speed: { road: 17.32, offRoad: 3.46 },
  slots: 15,
}

export interface PlannerCache {
  graph: RoadGraph | null
  /** Navigable water for ships; null disables sea legs. */
  seaGraph: RoadGraph | null
  /** Nearest control point per vertex, valid for `controlKey`. */
  nearest: Int32Array | null
  controlKey: string
}

export function createPlannerCache(
  graph: RoadGraph | null,
  seaGraph: RoadGraph | null = null,
): PlannerCache {
  return { graph, seaGraph, nearest: null, controlKey: '' }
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

  let blocked: ((v: number) => boolean) | undefined
  if (graph) {
    const control: Array<ControlPoint> = req.sites
      .filter((s) => s.iconType !== null && isControlPoint(s.iconType))
      .map((s) => ({ x: s.wx, y: s.wy, team: s.team }))
    // Control points never move within a war, so the expensive part is reused.
    const key = control
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(';')
    if (!cache.nearest || cache.controlKey !== key) {
      cache.nearest = nearestControlPoints(graph, control)
      cache.controlKey = key
    }
    const mask = blockedMask(
      graph,
      cache.nearest,
      control,
      req.faction,
      req.options.safeRoutesOnly,
      req.blockedPoints,
    )
    blocked = (v) => mask[v] === 1
  }

  const pinnedCapabilities = new Set(
    req.sites.flatMap((s) => (s.iconType === null ? s.capabilities : [])),
  )
  const drivenSpeed = (() => {
    if (req.goal.kind !== 'vehicle') return null
    const name = req.goal.vehicle
    const v = data.vehicles.find((x) => x.name === name)
    return v?.speed && v.offSpeed
      ? { road: v.speed, offRoad: v.offSpeed }
      : null
  })()

  const sea =
    req.options.allowSea === false
      ? null
      : seaTransportFor(data, cache.seaGraph)

  const run = (pickups: ReadonlyArray<PickupSource>): LogiPlan =>
    planRun({
      graph,
      sea,
      blocked,
      sites: req.sites,
      destinationId: req.destinationId,
      start: req.start,
      faction: req.faction,
      transport,
      drivenSpeed,
      requirements: expandRequirements(data, req.goal, {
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
  if ((stockOnly || !req.options.craftFromScratch) && req.pickups.length > 0) {
    const destination = req.sites.find((s) => s.id === req.destinationId)
    const siteById = new Map(req.sites.map((s) => [s.id, s]))
    // Nearest stock to the drop is offered first when several stockpiles hold an item.
    const ordered = [...req.pickups]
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
    stocked = run(ordered)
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

  if (plan.noLandRoute && !sea) {
    // No land route and no ship routing available: point at the nearest friendly seaport.
    const destination = req.sites.find((s) => s.id === req.destinationId)
    const seaports = req.sites.filter(
      (s) => s.iconType === SEAPORT_ICON && s.team === req.faction,
    )
    if (destination && seaports.length > 0) {
      const nearest = seaports.reduce((a, b) =>
        Math.hypot(a.wx - destination.wx, a.wy - destination.wy) <=
        Math.hypot(b.wx - destination.wx, b.wy - destination.wy)
          ? a
          : b,
      )
      plan = {
        ...plan,
        missing: [
          ...plan.missing,
          `No land route, and sea routing is off or unavailable. Nearest friendly seaport: ${nearest.label}.`,
        ],
      }
    }
  }

  return {
    ...plan,
    usedStockpiles,
    transport,
    hasRoads: graph !== null,
    deadline,
  }
}
