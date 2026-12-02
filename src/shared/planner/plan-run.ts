// Places a run's tasks at sites, orders them, and builds the timeline.
//
// 1. Candidates: for every task, the usable sites of its kind (friendly, reachable).
// 2. Baseline: exact search over visiting order and site choice that respects task
//    dependencies and minimises travel time (timers are the same wherever they run).
// 3. Interleaving: productions become "start" + "collect" visits; a collect is moved
//    later whenever doing other work during the timer lowers total active time.

import { Router, travelSeconds } from './router'
import { canCarry, carriedSizes } from './shippable'
import {
  DOCK_CAPABILITY,
  RAIL_STATION_CAPABILITY,
  hasCapability,
} from './site-kinds'
import { HANDLING_SEC } from './timing'
import { carsLoaded, stationSeconds } from './trains'
import { DOCK_TRANSFER_SEC, SEAPORT_TRANSFER_SEC } from './vessels'
import type { TeamId } from '../warapi-types'
import type { VehicleRow } from './recipe-types'
import type { Faction, Requirements, Task } from './requirements'
import type { RoadGraph, SpeedProfile } from './road-graph'
import type { JourneySegment, SeaNetwork, TrainSpeed } from './router'
import type { SelfDelivery } from './self-delivery'
import type { Train } from './trains'
import type { Vessel } from './vessels'

export interface PlanSite {
  id: string
  label: string
  wx: number
  wy: number
  /** War API iconType; null for pinned sites. */
  iconType: number | null
  team: TeamId
  /**
   * Who holds the ground the site stands on (nearest town base, relic base or keep).
   * Set for resource fields, which the War API always reports as neutral.
   */
  groundTeam?: TeamId
  /** Pinned sites only: what the site can do. */
  capabilities: Array<string>
}

/**
 * Why part of a plan is missing, so the UI can say what to do about it.
 * - unreachable-destination: the destination is cut off from every site the run could use.
 * - enemy-ground: every resource field of a kind is on enemy-held ground.
 * - no-route: sites exist but none can reach the destination.
 * - none-on-map: no friendly site of that kind exists.
 * - needs-pin: a player-built facility is needed and no pinned site has it.
 */
export type MissingKind =
  | 'unreachable-destination'
  | 'enemy-ground'
  | 'no-route'
  | 'none-on-map'
  | 'needs-pin'

export interface Transport {
  name: string
  speed: SpeedProfile
  slots: number
}

/** War API iconType of a Seaport. */
export const SEAPORT_ICON = 52

export type PortKind = 'seaport' | 'dock'

/** A friendly Seaport, or a pinned site marked as a dock; null when not a port. */
export function portKind(site: PlanSite, faction: Faction): PortKind | null {
  if (site.iconType === SEAPORT_ICON && site.team === faction) return 'seaport'
  if (site.iconType === null && site.capabilities.includes(DOCK_CAPABILITY)) {
    return 'dock'
  }
  return null
}

export interface PlanRunInput {
  graph: RoadGraph | null
  /** The water ships may sail. Legs only go by ship when this and `ship` are both set. */
  sea?: SeaNetwork | null
  /** The ship this run sails between ports. */
  ship?: Vessel | null
  /**
   * The train this run may ride between rail stations. Legs only go by rail when this is
   * set and the router has a rail network (`Router.setRail`).
   */
  train?: Train | null
  /** Vertices the run may not enter (enemy ground, blocked points). */
  blocked?: (v: number) => boolean
  /**
   * A router built from the same graph, blocked mask and sea, shared by several plans so
   * their road searches are only done once. Built from the fields above when absent.
   */
  router?: Router
  sites: ReadonlyArray<PlanSite>
  destinationId: string
  start: { wx: number; wy: number } | null
  requirements: Requirements
  faction: Faction
  transport: Transport
  /** For vehicle runs: speed of the delivered vehicle once it exists. */
  drivenSpeed: SpeedProfile | null
  /**
   * For vehicle runs: the delivered vehicle, whose size decides whether the ship can
   * carry it. Absent or null: its size is unknown, so no ship carries it.
   */
  drivenVehicle?: Pick<VehicleRow, 'name' | 'shippableSize'> | null
  /**
   * Vehicle runs: once the vehicle exists it moves the run itself (drives, or sails) and
   * carries what is left in its own slots. Null or absent: a truck hauls throughout.
   */
  selfDelivery?: SelfDelivery | null
  candidatesPerTask?: number
  /** Task id to the site that task must use when it still can, e.g. after a reroute. */
  keepSites?: Readonly<Record<string, string>>
}

export type StepAction =
  'gather' | 'produce' | 'start' | 'collect' | 'pickup' | 'deliver'

export interface PlanStep {
  taskId: string
  action: StepAction
  title: string
  detail: string
  siteId: string | null
  siteLabel: string
  wx: number | null
  wy: number | null
  /** Active-clock time of arrival. */
  arriveSec: number
  /** Time spent working here (gathering, loading). */
  workSec: number
  /** Time spent waiting on a timer here; for a phase break this is not active time. */
  waitSec: number
  phase: number
  phaseBreak: boolean
  estimate: boolean
  /** What this step yields, for re-planning a run that is partly done. */
  item: string
  units: number
  dependsOn: Array<string>
}

export interface PlanLeg {
  /** Index of the step this leg arrives at. */
  toStep: number
  /** Router ids of the leg's two ends, the keys of its via points. Absent on older runs. */
  from?: string
  to?: string
  /** Where the user's via points sit on the road, in order; absent when there are none. */
  vias?: Array<[number, number]>
  path: Array<[number, number]>
  metres: number
  travelSec: number
  approximate: boolean
  /** Trips needed to move the cargo carried on this leg (by truck). */
  loads: number
  /** Ship seconds of travelSec, all ship trips and port handling included; 0 on land. */
  sailSec?: number
  /** Land and sea parts, present only when part of the leg goes by ship. */
  segments?: Array<JourneySegment>
  /** Present only when part of the leg goes by ship. */
  sea?: LegSea
  /** Train seconds of travelTime, all train trips and stations included; 0 or absent otherwise. */
  railSec?: number
  /** Present only when part of the leg goes by train. */
  rail?: LegRail
  /** Points on the bridges this leg drives over, in order; absent when none. */
  bridges?: Array<[number, number]>
  /** The delivered vehicle moves itself (and the cargo) on this leg; no truck goes. */
  own?: LegOwn
}

export interface LegOwn {
  vehicle: string
  mode: 'drive' | 'sail'
  /** Sail legs: the water passes enemy-held coast. */
  enemyCoast?: boolean
}

export interface LegSea {
  fromPort: string
  toPort: string
  /** Absent on runs saved before docks. */
  fromKind?: PortKind
  toKind?: PortKind
  ship: string
  loads: number
  /** Loading and unloading seconds within sailSec. */
  portSec?: number
  /** Seconds the same leg would take by road alone; null when no road joins them. */
  landOnlySec?: number | null
  /** The sailed stretch passes enemy-held coast. */
  enemyCoast?: boolean
}

export interface LegRail {
  fromStation: string
  toStation: string
  /** Pinned site ids of the two stations, to check later that the line still runs. */
  fromStationId: string
  toStationId: string
  /** Train name, e.g. "BMS Black Bolt + 4 flatbed cars". */
  train: string
  /** Cars loaded each trip. */
  cars: number
  loads: number
  /** Station seconds within railSec. */
  stationSec: number
  /** Seconds the same leg would take by road alone; null when no road joins them. */
  landOnlySec: number | null
  /** The track used includes a straight link, so the time is an estimate. */
  approximate: boolean
  /** The track runs over enemy-held ground. */
  enemyGround: boolean
  /** Vehicle runs: the packaged vehicle riding a flatbed car. */
  vehicle?: string
}

export interface PlanTotals {
  activeSec: number
  elapsedSec: number
  travelSec: number
  /** Part of travelSec spent on ships and at ports. Absent on runs saved before ships. */
  sailSec?: number
  /** Part of travelSec spent on trains and at stations. Absent on runs saved before rail. */
  railSec?: number
  workSec: number
  waitSec: number
  metres: number
  phases: number
}

export interface LogiPlan {
  /** False when no route exists at all. */
  ok: boolean
  /** False when some task could not be placed (missing facility, locked tech). */
  complete: boolean
  /** Some site this run needs cannot be reached from the destination (by road or sea). */
  noLandRoute: boolean
  steps: Array<PlanStep>
  legs: Array<PlanLeg>
  totals: PlanTotals
  /** Active time of the plan before interleaving, for comparison. */
  sequentialActiveSec: number
  warnings: Array<string>
  missing: Array<string>
  /** The kinds of problem behind `missing`, once each. Absent on older saved runs. */
  missingKinds?: Array<MissingKind>
}

export const START_ID = '__start'
const MAX_EXACT_TASKS = 13

export const isResourceType = (t: number) =>
  [20, 21, 22, 23, 32, 38, 40, 61, 62, 75].includes(t)

/** The usable sites for a task, and how many fields were left out for enemy ground. */
function eligibleSites(
  task: Task,
  input: PlanRunInput,
): { sites: Array<PlanSite>; enemyGround: number } {
  if (task.fixedSiteId) {
    return {
      sites: input.sites.filter((s) => s.id === task.fixedSiteId),
      enemyGround: 0,
    }
  }
  const kind = task.site
  if (kind.type === 'world') {
    const enemy = input.faction === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
    let enemyGround = 0
    const sites = input.sites.filter((s) => {
      if (s.iconType === null || !kind.iconTypes.includes(s.iconType)) {
        return false
      }
      // Production must be ours.
      if (s.team === input.faction) return true
      // Resource fields are neutral, but never gather on ground the enemy holds, even
      // when the roads there are open to the run.
      if (s.team !== 'NONE' || !isResourceType(s.iconType)) return false
      if (s.groundTeam === enemy) {
        enemyGround++
        return false
      }
      return true
    })
    return { sites, enemyGround }
  }
  return {
    sites: input.sites.filter(
      (s) =>
        s.iconType === null && hasCapability(s.capabilities, kind.capability),
    ),
    enemyGround: 0,
  }
}

/** Candidate checks per task before giving up on finding reachable sites. */
const MAX_REACH_CHECKS = 24
/** Friendly sites tried to tell a cut-off destination from a missing route. */
const DESTINATION_PROBES = 8
/** Probes are at least this far from the destination (~1 km), off its own patch of road. */
const PROBE_MIN_UNITS = 460

const dist2 = (a: { wx: number; wy: number }, b: { wx: number; wy: number }) =>
  (a.wx - b.wx) ** 2 + (a.wy - b.wy) ** 2

function nearestOf(
  sites: ReadonlyArray<PlanSite>,
  to: { wx: number; wy: number },
  k: number,
): Array<PlanSite> {
  return [...sites].sort((a, b) => dist2(a, to) - dist2(b, to)).slice(0, k)
}

const fmtQty = (n: number) => n.toLocaleString('en-US')

const crateList = (items: ReadonlyArray<{ item: string; qty: number }>) =>
  items
    .map((i) => `${fmtQty(i.qty)} crate${i.qty === 1 ? '' : 's'} of ${i.item}`)
    .join(', ')

function describe(task: Task): { title: string; detail: string } {
  const amount =
    task.unit === 'vehicles'
      ? task.qty === 1
        ? task.item
        : `${fmtQty(task.qty)} × ${task.item}`
      : task.unit === 'crates'
        ? `${fmtQty(task.qty)} crate${task.qty === 1 ? '' : 's'} of ${task.item}`
        : `${fmtQty(task.qty)} ${task.item}`
  const bring = task.inputs.map((i) => `${fmtQty(i.qty)} ${i.item}`).join(', ')
  switch (task.kind) {
    case 'gather':
      return { title: `Gather ${amount}`, detail: '' }
    case 'pickup':
      return { title: `Pick up ${amount}`, detail: '' }
    case 'deliver':
      return {
        title:
          task.unit === 'vehicles'
            ? `Deliver ${task.item}${
                task.inputs.length > 1
                  ? ` loaded with ${crateList(task.inputs.slice(1))}`
                  : ''
              }`
            : `Deliver ${crateList(task.inputs)}`,
        detail: '',
      }
    case 'produce':
      return {
        title: `${task.unit === 'vehicles' ? 'Build' : 'Make'} ${amount}`,
        detail: bring ? `Uses ${bring}` : '',
      }
  }
}

interface Event {
  task: number
  type: 'gather' | 'pickup' | 'submit' | 'collect'
}

export function planRun(input: PlanRunInput): LogiPlan {
  const { requirements, transport } = input
  const warnings = [...requirements.warnings]
  const missing = [...requirements.missing]
  const destination = input.sites.find((s) => s.id === input.destinationId)
  const empty: LogiPlan = {
    ok: false,
    complete: false,
    noLandRoute: false,
    steps: [],
    legs: [],
    totals: {
      activeSec: 0,
      elapsedSec: 0,
      travelSec: 0,
      workSec: 0,
      waitSec: 0,
      metres: 0,
      phases: 1,
    },
    sequentialActiveSec: 0,
    warnings,
    missing,
  }
  if (!destination) {
    missing.push('The destination no longer exists on the map.')
    return empty
  }

  const router =
    input.router ?? new Router(input.graph, input.blocked, input.sea ?? null)
  const sea = router.hasSea && input.ship ? input.ship : null
  router.add(destination.id, destination.wx, destination.wy, { anchor: true })
  // A shared router keeps points by id, and a re-plan moves the start: key it by place.
  const startId = input.start
    ? `${START_ID}@${input.start.wx.toFixed(1)},${input.start.wy.toFixed(1)}`
    : START_ID
  if (input.start) {
    router.add(startId, input.start.wx, input.start.wy, {
      ignoreBlocked: true,
      anchor: true,
    })
  }
  const kinds = new Map<string, PortKind>()
  if (router.hasSea && input.graph) {
    for (const s of input.sites) {
      const kind = portKind(s, input.faction)
      if (!kind) continue
      kinds.set(s.id, kind)
      router.add(s.id, s.wx, s.wy)
      router.addPort(
        s.id,
        kind === 'dock' ? DOCK_TRANSFER_SEC : SEAPORT_TRANSFER_SEC,
      )
    }
  }
  const train = router.hasRail ? (input.train ?? null) : null
  /** For reachability only: the train with one car loaded. */
  const reachTrain: TrainSpeed | null = train
    ? { speed: train.speed, stationSec: stationSeconds(1) }
    : null
  if (train) {
    for (const s of input.sites) {
      if (s.iconType !== null) continue
      if (!s.capabilities.includes(RAIL_STATION_CAPABILITY)) continue
      router.add(s.id, s.wx, s.wy)
      router.addStation(s.id)
    }
  }

  const deliver = requirements.tasks.find(
    (t) => t.id === requirements.deliverId,
  )!
  const work = requirements.tasks.filter((t) => t.kind !== 'deliver')
  const K = input.candidatesPerTask ?? (work.length > 10 ? 4 : 6)

  // --- 1. Candidates -------------------------------------------------------
  const placed: Array<Task> = []
  const candidates: Array<Array<PlanSite>> = []
  const unplaced: Array<Task> = []
  const problems = new Set<MissingKind>()
  const own = input.selfDelivery ?? null
  const sails = own?.mode === 'sail' ? own : null
  const reachesTo = (s: PlanSite, to: string) => {
    router.add(s.id, s.wx, s.wy)
    const j = router.journey(s.id, to, transport.speed, sea, reachTrain)
    return Number.isFinite(j.landSec + j.seaSec + j.railSec)
  }
  /** A ship that sails itself must find water from where it is built to the destination. */
  const sailsToDestination = (s: PlanSite) => {
    router.add(s.id, s.wx, s.wy)
    return router.sail(s.id, destination.id) !== null
  }
  // Where a ship that sails itself can be launched; what it is built from goes there.
  const sailTask = sails
    ? work.find((t) => t.item === sails.vehicle)
    : undefined
  const launches = sailTask
    ? nearestOf(
        eligibleSites(sailTask, input).sites.filter(sailsToDestination),
        destination,
        3,
      )
    : []
  const reaches = (s: PlanSite, task?: Task) => {
    if (sailTask && task?.item === sailTask.item) return sailsToDestination(s)
    return (
      reachesTo(s, destination.id) ||
      launches.some((l) => l.id === s.id || reachesTo(s, l.id))
    )
  }
  const candidateById = new Map<string, Array<PlanSite>>()
  const failed = new Map<string, MissingKind>()
  // Tasks are listed outermost first; inputs go first so a dependant can look for sites
  // near where its inputs come from.
  for (const task of [...work].reverse()) {
    const { sites: eligible, enemyGround } = eligibleSites(task, input)
    // Near the destination, plus near wherever each input is likely to come from, so a
    // refinery next to the chosen field is considered even if it is far from the drop.
    const picked = new Map<string, PlanSite>()
    for (const s of nearestOf(eligible, destination, K)) picked.set(s.id, s)
    for (const depId of task.dependsOn) {
      for (const depSite of candidateById.get(depId) ?? []) {
        const near = nearestOf(eligible, depSite, 1)[0] as PlanSite | undefined
        if (near) picked.set(near.id, near)
      }
    }
    if (input.start) {
      const near = nearestOf(eligible, input.start, 1)[0] as
        PlanSite | undefined
      if (near) picked.set(near.id, near)
    }
    // Drop sites with no route to the destination, by road, ship or train. When the
    // nearest are cut off, keep looking further out rather than giving up.
    let list = [...picked.values()].filter((s) => reaches(s, task))
    let checks = picked.size
    for (const s of nearestOf(eligible, destination, eligible.length)) {
      if (list.length >= K || checks >= MAX_REACH_CHECKS) break
      if (picked.has(s.id)) continue
      checks++
      if (reaches(s, task)) list.push(s)
    }
    list = nearestOf(list, destination, Math.max(K, 8))
    // A site the run already uses stays when it still can (only the roads changed).
    const keepId = input.keepSites?.[task.id]
    const kept = keepId ? eligible.find((s) => s.id === keepId) : undefined
    if (kept && reaches(kept, task)) list = [kept]
    if (list.length === 0) {
      failed.set(
        task.id,
        eligible.length > 0
          ? 'no-route'
          : enemyGround > 0
            ? 'enemy-ground'
            : task.site.type === 'world'
              ? 'none-on-map'
              : 'needs-pin',
      )
      continue
    }
    candidateById.set(task.id, list)
  }
  for (const task of work) {
    const list = candidateById.get(task.id)
    if (list) {
      placed.push(task)
      candidates.push(list)
    } else {
      unplaced.push(task)
    }
  }

  // A destination cut off from the map fails every task: say that once, not per site.
  const noLandRoute = [...failed.values()].includes('no-route')
  const ways = ['land', sea ? 'sea' : null, train ? 'rail' : null]
    .filter(Boolean)
    .join(', ')
    .replace(/, ([^,]*)$/, ' or $1')
  // Friendly sites well away from the destination: if none of them can reach it, the
  // destination is cut off, whatever the run needs.
  const destinationConnected = () =>
    nearestOf(
      input.sites.filter(
        (s) =>
          s.team === input.faction &&
          dist2(s, destination) >= PROBE_MIN_UNITS ** 2,
      ),
      destination,
      DESTINATION_PROBES,
    ).some((s) => reaches(s))
  const cutOff = noLandRoute && !destinationConnected()
  if (cutOff) {
    problems.add('unreachable-destination')
    missing.push(
      `Nothing this run needs can reach ${destination.label} by ${ways}. It is off the road network or on a stretch of road that joins nothing else. Deliver to a nearby base instead${sea ? ', or pin a dock on its shore if ships can land there' : ''}.`,
    )
  }
  // A ship sailing itself to a destination with no water beside it: say so once.
  const dryDestination = sails !== null && !router.onWater(destination.id)
  if (dryDestination) {
    problems.add('no-route')
    missing.push(
      router.hasSea
        ? `${sails.vehicle} sails itself, but ${destination.label} is not on navigable water. Deliver it to a Seaport, or to a site on the shore.`
        : `${sails.vehicle} sails itself, and there is no water data to route it.`,
    )
  }
  for (const task of unplaced) {
    const why = failed.get(task.id)!
    if (why === 'no-route' && cutOff) continue
    if (why === 'no-route' && dryDestination && task === sailTask) continue
    problems.add(why)
    const label = task.site.label
    if (why === 'no-route') {
      missing.push(
        `No friendly ${label} can reach ${destination.label} by ${ways}, so ${task.item} cannot be made on this run.`,
      )
    } else if (why === 'enemy-ground') {
      missing.push(
        `Every ${label} for ${task.item} is on enemy-held ground. Pick up ${task.item} from a stockpile instead.`,
      )
    } else if (why === 'none-on-map') {
      missing.push(`No friendly ${label} is on the map for ${task.item}.`)
    } else if (!missing.some((m) => m.includes(task.item))) {
      missing.push(`${task.item} needs a ${label}: pin a site.`)
    }
  }
  if (noLandRoute && !cutOff && sea && !router.reachesPort(destination.id)) {
    // Ships cannot help: nothing joins the destination to a port. Islets without a
    // Seaport are reached by landing on a beach, which is what a dock pin is for.
    missing.push(
      `No friendly port can be reached from ${destination.label} by land. If ships can land on its shore, pin a dock there.`,
    )
  }
  // Requirements already reported facilities nobody has pinned.
  if (requirements.missing.some((m) => m.includes('pin'))) {
    problems.add('needs-pin')
  }

  const n = placed.length
  const indexOf = new Map(placed.map((t, i) => [t.id, i]))
  const depMask = placed.map((t) =>
    t.dependsOn.reduce((m, id) => {
      const i = indexOf.get(id)
      return i === undefined ? m : m | (1 << i)
    }, 0),
  )
  // Which tasks consume task i's output (bit n = the final delivery).
  const consumerMask = placed.map((t) => {
    let m = deliver.dependsOn.includes(t.id) ? 1 << n : 0
    placed.forEach((c, j) => {
      if (c.dependsOn.includes(t.id)) m |= 1 << j
    })
    return m
  })

  /** Inventory slots being hauled once the tasks in `mask` are done. */
  const carried = (mask: number): number => {
    let slots = 0
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue
      if (consumerMask[i] & ~mask) slots += placed[i].cargoSlots
    }
    return slots
  }
  // Both depend only on which tasks are done, and the search asks millions of times.
  const loadsCache = new Uint16Array(1 << Math.min(n, 20))
  /** Trips needed to haul the cargo: in the truck, or in the vehicle once it moves itself. */
  const loadsFor = (mask: number) => {
    if (loadsCache[mask] === 0) {
      const slots = ownMoves(mask) ? own!.slots : transport.slots
      loadsCache[mask] = Math.max(
        1,
        Math.ceil(carried(mask) / Math.max(1, slots)),
      )
    }
    return loadsCache[mask]
  }
  const shipLoadsCache = new Uint16Array(1 << Math.min(n, 20))
  const shipLoadsFor = (mask: number) => {
    if (shipLoadsCache[mask] === 0) {
      shipLoadsCache[mask] = Math.max(
        1,
        Math.ceil(carried(mask) / Math.max(1, sea?.slots ?? 1)),
      )
    }
    return shipLoadsCache[mask]
  }
  const drivenVehicle = input.drivenVehicle ?? null
  // A vehicle picked up from stock exists as much as one built on the run.
  const vehicleMask = placed.reduce(
    (m, t, i) =>
      t.unit === 'vehicles' ||
      (drivenVehicle !== null && t.item === drivenVehicle.name)
        ? m | (1 << i)
        : m,
    0,
  )
  /** The tasks that make or pick up the vehicle that moves itself. */
  const ownMask = own
    ? placed.reduce((m, t, i) => (t.item === own.vehicle ? m | (1 << i) : m), 0)
    : 0
  const ownCache = new Uint8Array(1 << Math.min(n, 20))
  /**
   * The delivered vehicle exists and moves the run itself. A land vehicle with no slots
   * cannot carry the rest of the cargo, so a truck still goes with it until that is gone.
   */
  const ownMoves = (mask: number): boolean => {
    if (!own || !(mask & ownMask)) return false
    if (ownCache[mask] === 0) {
      ownCache[mask] =
        own.mode === 'sail' || own.slots > 0 || carried(mask) === 0 ? 2 : 1
    }
    return ownCache[mask] === 2
  }
  const drivenIsSlower =
    input.drivenSpeed !== null && input.drivenSpeed.road < transport.speed.road
  const speedFor = (mask: number): SpeedProfile =>
    ownMoves(mask) && own!.mode === 'drive'
      ? own!.speed
      : drivenIsSlower && mask & vehicleMask
        ? input.drivenSpeed!
        : transport.speed
  const shipTakesVehicle = sea !== null && canCarry(sea.type, drivenVehicle)
  /**
   * Once the delivered vehicle exists, only a ship that can carry it may sail, and none
   * when the vehicle moves itself: it drives on land, or is a ship itself.
   */
  const shipFor = (mask: number): Vessel | null =>
    sea && !ownMoves(mask) && (!(mask & vehicleMask) || shipTakesVehicle)
      ? sea
      : null
  const trainTakesVehicle =
    train !== null && canCarry('Flatbed Car', drivenVehicle)
  const trainLoadsCache = new Uint16Array(1 << Math.min(n, 20))
  const trainLoadsFor = (mask: number) => {
    if (trainLoadsCache[mask] === 0) {
      trainLoadsCache[mask] =
        mask & vehicleMask
          ? 1
          : Math.max(
              1,
              Math.ceil(carried(mask) / Math.max(1, train?.slots ?? 1)),
            )
    }
    return trainLoadsCache[mask]
  }
  type RunTrain = TrainSpeed & { cars: number }
  const trainSpeeds = new Map<number, RunTrain>()
  /** Once the delivered vehicle exists, the train only runs if a flatbed car takes it. */
  const trainFor = (mask: number): RunTrain | null => {
    if (!train || ownMoves(mask)) return null
    const vehicle = (mask & vehicleMask) !== 0
    if (vehicle && !trainTakesVehicle) return null
    const cars = carsLoaded(train, carried(mask) / trainLoadsFor(mask), vehicle)
    let t = trainSpeeds.get(cars)
    if (!t) {
      t = { speed: train.speed, stationSec: stationSeconds(cars), cars }
      trainSpeeds.set(cars, t)
    }
    return t
  }
  /** Travel seconds between two points given what has been done so far. */
  const legSeconds = (from: string, to: string, mask: number): number => {
    if (from === to) return 0
    if (sails && ownMoves(mask)) {
      // A ship with no hold cannot take cargo along; plan-entry reports that up front.
      if (sails.slots === 0 && carried(mask) > 0) return Infinity
      const water = router.sail(from, to)
      if (!water) return Infinity
      return (water.metres / sails.speed) * (2 * loadsFor(mask) - 1)
    }
    const j = router.journey(
      from,
      to,
      speedFor(mask),
      shipFor(mask),
      trainFor(mask),
    )
    if (!Number.isFinite(j.landSec)) return Infinity
    // Trucks, ships and trains each shuttle for their own number of loads.
    return (
      j.landSec * (2 * loadsFor(mask) - 1) +
      (j.via?.mode === 'sea' ? j.seaSec * (2 * shipLoadsFor(mask) - 1) : 0) +
      (j.via?.mode === 'rail' ? j.railSec * (2 * trainLoadsFor(mask) - 1) : 0)
    )
  }

  // --- 2. Baseline order and sites ----------------------------------------
  const order: Array<number> = []
  const chosen: Array<number> = new Array<number>(n).fill(0)

  if (n > 0 && n <= MAX_EXACT_TASKS) {
    const maxK = Math.max(...candidates.map((c) => c.length))
    const states = (1 << n) * n * maxK
    const best = new Float64Array(states).fill(Infinity)
    const parent = new Int32Array(states).fill(-1)
    const idx = (mask: number, i: number, c: number) =>
      (mask * n + i) * maxK + c
    for (let i = 0; i < n; i++) {
      if (depMask[i] !== 0) continue
      candidates[i].forEach((site, c) => {
        best[idx(1 << i, i, c)] = input.start
          ? legSeconds(startId, site.id, 0)
          : 0
      })
    }
    const full = (1 << n) - 1
    for (let mask = 1; mask <= full; mask++) {
      for (let i = 0; i < n; i++) {
        if (!(mask & (1 << i))) continue
        for (let c = 0; c < candidates[i].length; c++) {
          const here = best[idx(mask, i, c)]
          if (!Number.isFinite(here)) continue
          const from = candidates[i][c].id
          for (let j = 0; j < n; j++) {
            if (mask & (1 << j)) continue
            if ((depMask[j] & mask) !== depMask[j]) continue
            const nextMask = mask | (1 << j)
            for (let c2 = 0; c2 < candidates[j].length; c2++) {
              const t = here + legSeconds(from, candidates[j][c2].id, mask)
              const k = idx(nextMask, j, c2)
              if (t < best[k]) {
                best[k] = t
                parent[k] = idx(mask, i, c)
              }
            }
          }
        }
      }
    }
    let end = -1
    let endCost = Infinity
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < candidates[i].length; c++) {
        const here = best[idx(full, i, c)]
        if (!Number.isFinite(here)) continue
        const t = here + legSeconds(candidates[i][c].id, destination.id, full)
        if (t < endCost) {
          endCost = t
          end = idx(full, i, c)
        }
      }
    }
    if (end === -1) {
      missing.push(
        sea
          ? 'No land or sea route connects the sites this run needs.'
          : 'No land route connects the sites this run needs.',
      )
      problems.add('no-route')
      return {
        ...empty,
        missing,
        noLandRoute: true,
        missingKinds: [...problems],
      }
    }
    for (let k = end; k !== -1; k = parent[k]) {
      const c = k % maxK
      const i = Math.floor(k / maxK) % n
      order.push(i)
      chosen[i] = c
    }
    order.reverse()
  } else if (n > 0) {
    // Too many tasks for the exact search: nearest available task first.
    warnings.push(
      'This run has many steps, so the route is a good one rather than the best possible.',
    )
    let mask = 0
    let at: string | null = input.start ? startId : null
    while (order.length < n) {
      let pick = -1
      let pickC = 0
      let pickT = Infinity
      for (let j = 0; j < n; j++) {
        if (mask & (1 << j)) continue
        if ((depMask[j] & mask) !== depMask[j]) continue
        for (let c = 0; c < candidates[j].length; c++) {
          const t = at ? legSeconds(at, candidates[j][c].id, mask) : 0
          if (t < pickT) {
            pickT = t
            pick = j
            pickC = c
          }
        }
      }
      if (pick === -1) break
      order.push(pick)
      chosen[pick] = pickC
      mask |= 1 << pick
      at = candidates[pick][pickC].id
    }
  }

  const siteOf = (i: number) => candidates[i][chosen[i]]

  // --- 3. Timeline, with interleaving --------------------------------------
  const baseline: Array<Event> = order.flatMap((i): Array<Event> => {
    const t = placed[i]
    if (t.kind === 'gather') return [{ task: i, type: 'gather' }]
    if (t.kind === 'pickup') return [{ task: i, type: 'pickup' }]
    return [
      { task: i, type: 'submit' },
      { task: i, type: 'collect' },
    ]
  })

  interface Sim {
    activeSec: number
    elapsedSec: number
    travelSec: number
    workSec: number
    waitSec: number
    rows: Array<{
      event: Event
      arriveSec: number
      workSec: number
      waitSec: number
      travelSec: number
      loads: number
      shipLoads: number
      trainLoads: number
      speed: SpeedProfile
      ship: Vessel | null
      train: RunTrain | null
      /** The delivered vehicle exists, so it is what is carried. */
      vehicle: boolean
      /** The delivered vehicle moves itself on the leg here. */
      own: boolean
      phase: number
      phaseBreak: boolean
      from: string | null
    }>
    final: {
      travelSec: number
      loads: number
      shipLoads: number
      trainLoads: number
      speed: SpeedProfile
      ship: Vessel | null
      train: RunTrain | null
      vehicle: boolean
      own: boolean
      from: string | null
      phase: number
    }
  }

  const simulate = (events: ReadonlyArray<Event>): Sim => {
    let active = 0
    let elapsed = 0
    let travelTotal = 0
    let workTotal = 0
    let waitTotal = 0
    let mask = 0
    let phase = 1
    let at: string | null = input.start ? startId : null
    const ready = new Map<number, number>()
    const rows: Sim['rows'] = []
    for (const event of events) {
      const task = placed[event.task]
      const site = siteOf(event.task)
      // The leg here is travelled with what was done before this stop.
      const before = mask
      const travel = at ? legSeconds(at, site.id, mask) : 0
      const loads = at && at !== site.id ? loadsFor(mask) : 1
      active += travel
      elapsed += travel
      travelTotal += travel
      const arrive = active
      let workSec = 0
      let wait = 0
      let phaseBreak = false
      if (event.type === 'gather') {
        workSec = task.durationSec
        mask |= 1 << event.task
      } else if (event.type === 'pickup') {
        workSec = HANDLING_SEC
        mask |= 1 << event.task
      } else if (event.type === 'submit') {
        workSec = HANDLING_SEC
        ready.set(event.task, elapsed + workSec + task.durationSec)
      } else {
        wait = Math.max(0, (ready.get(event.task) ?? 0) - elapsed)
        if (task.splitsPhase && wait > 0) {
          // Order now, come back later: the wait is not active time.
          phaseBreak = true
          elapsed += wait
          phase += 1
        } else {
          active += wait
          elapsed += wait
        }
        waitTotal += wait
        mask |= 1 << event.task
      }
      active += workSec
      elapsed += workSec
      workTotal += workSec
      rows.push({
        event,
        arriveSec: arrive,
        workSec,
        waitSec: wait,
        travelSec: travel,
        loads,
        shipLoads: shipLoadsFor(before),
        trainLoads: trainLoadsFor(before),
        speed: speedFor(before),
        ship: shipFor(before),
        train: trainFor(before),
        vehicle: (before & vehicleMask) !== 0,
        own: ownMoves(before),
        phase: phaseBreak ? phase - 1 : phase,
        phaseBreak,
        from: at,
      })
      at = site.id
    }
    const finalTravel = at ? legSeconds(at, destination.id, mask) : 0
    active += finalTravel
    elapsed += finalTravel
    travelTotal += finalTravel
    return {
      activeSec: active,
      elapsedSec: elapsed,
      travelSec: travelTotal,
      workSec: workTotal,
      waitSec: waitTotal,
      rows,
      final: {
        travelSec: finalTravel,
        loads: at && at !== destination.id ? loadsFor(mask) : 1,
        shipLoads: shipLoadsFor(mask),
        trainLoads: trainLoadsFor(mask),
        speed: speedFor(mask),
        ship: shipFor(mask),
        train: trainFor(mask),
        vehicle: (mask & vehicleMask) !== 0,
        own: ownMoves(mask),
        from: at,
        phase,
      },
    }
  }

  const sequential = simulate(baseline)
  let events = baseline
  let current = sequential
  // Move one "collect" later at a time while that lowers active time.
  for (let round = 0; round < 24; round++) {
    let improved: { events: Array<Event>; sim: Sim } | null = null
    for (let ci = 0; ci < events.length; ci++) {
      if (events[ci].type !== 'collect') continue
      const p = events[ci].task
      const without = events.filter((_, k) => k !== ci)
      for (let pos = ci + 1; pos <= without.length; pos++) {
        // Anything that needs p's output must stay after the collect.
        const moved = without[pos - 1]
        if (depMask[moved.task] & (1 << p)) break
        const trial = [
          ...without.slice(0, pos),
          events[ci],
          ...without.slice(pos),
        ]
        const sim = simulate(trial)
        if (
          sim.activeSec <
          (improved?.sim.activeSec ?? current.activeSec) - 1
        ) {
          improved = { events: trial, sim }
        }
      }
    }
    if (!improved) break
    events = improved.events
    current = improved.sim
  }

  // --- 4. Steps and legs ---------------------------------------------------
  const steps: Array<PlanStep> = []
  const legs: Array<PlanLeg> = []
  let metres = 0
  let sailTotal = 0
  let railTotal = 0
  const labelOf = (id: string) =>
    input.sites.find((s) => s.id === id)?.label ?? id
  const addLeg = (
    from: string | null,
    to: string,
    travelSec: number,
    loads: number,
    shipLoads: number,
    trainLoads: number,
    speed: SpeedProfile,
    ship: Vessel | null,
    trainSpeed: RunTrain | null,
    vehicleLeg = false,
    ownLeg = false,
  ) => {
    if (!from || from === to) return
    if (ownLeg && sails) {
      // The ship sails itself: one stretch of water, no trucks and no ports.
      const water = router.sail(from, to)
      const points = water?.points ?? []
      const length = water?.metres ?? 0
      metres += length * (2 * loads - 1)
      sailTotal += travelSec
      legs.push({
        toStep: steps.length,
        from,
        to,
        path: points,
        metres: length,
        travelSec,
        approximate: false,
        loads,
        sailSec: travelSec,
        segments: [{ mode: 'sea', path: points, metres: length }],
        own: {
          vehicle: sails.vehicle,
          mode: 'sail',
          ...(water?.enemyCoast ? { enemyCoast: true } : {}),
        },
      })
      return
    }
    const path = router.journeyPath(from, to, speed, ship, trainSpeed)
    const j = router.journey(from, to, speed, ship, trainSpeed)
    const tripsOf = (mode: JourneySegment['mode']) =>
      2 * (mode === 'sea' ? shipLoads : mode === 'rail' ? trainLoads : loads) -
      1
    for (const seg of path.segments) metres += seg.metres * tripsOf(seg.mode)
    const shipTrips = 2 * shipLoads - 1
    const byShip = path.via?.mode === 'sea' && ship !== null
    const byRail = path.via?.mode === 'rail' && train !== null
    const sailSec = byShip ? j.seaSec * shipTrips : 0
    sailTotal += sailSec
    const trainTrips = 2 * trainLoads - 1
    const railSec = byRail ? j.railSec * trainTrips : 0
    railTotal += railSec
    const landOnly =
      travelSeconds(router.cost(from, to), speed) * (2 * loads - 1)
    const vias = path.via ? [] : router.viaPoints(from, to)
    legs.push({
      toStep: steps.length,
      from,
      to,
      ...(vias.length > 0 ? { vias } : {}),
      path: path.points,
      metres: path.metres,
      travelSec,
      approximate: j.approximate,
      loads,
      ...(path.bridges.length > 0
        ? { bridges: path.bridges.map((b): [number, number] => [b.x, b.y]) }
        : {}),
      ...(ownLeg && own
        ? { own: { vehicle: own.vehicle, mode: 'drive' } }
        : {}),
      ...(byRail && path.via
        ? {
            railSec,
            segments: path.segments,
            rail: {
              fromStation: labelOf(path.via.from),
              toStation: labelOf(path.via.to),
              fromStationId: path.via.from,
              toStationId: path.via.to,
              train: train.name,
              cars: trainSpeed!.cars,
              loads: trainLoads,
              stationSec: j.portSec * trainTrips,
              landOnlySec: Number.isFinite(landOnly) ? landOnly : null,
              approximate: j.railApproximate,
              enemyGround: j.enemyGround,
              ...(vehicleLeg
                ? { vehicle: drivenVehicle?.name ?? 'the vehicle' }
                : {}),
            },
          }
        : {}),
      ...(byShip && path.via
        ? {
            sailSec,
            segments: path.segments,
            sea: {
              fromPort: labelOf(path.via.from),
              toPort: labelOf(path.via.to),
              fromKind: kinds.get(path.via.from) ?? 'seaport',
              toKind: kinds.get(path.via.to) ?? 'seaport',
              ship: ship.name,
              loads: shipLoads,
              portSec: j.portSec * shipTrips,
              // JSON has no Infinity, and runs are saved as JSON.
              landOnlySec: Number.isFinite(landOnly) ? landOnly : null,
              enemyCoast: j.enemyCoast,
            },
          }
        : {}),
    })
  }

  for (let r = 0; r < current.rows.length; r++) {
    const row = current.rows[r]
    const task = placed[row.event.task]
    const site = siteOf(row.event.task)
    const text = describe(task)
    const next = current.rows[r + 1] as Sim['rows'][number] | undefined
    const merged =
      row.event.type === 'submit' &&
      next !== undefined &&
      next.event.type === 'collect' &&
      next.event.task === row.event.task
    addLeg(
      row.from,
      site.id,
      row.travelSec,
      row.loads,
      row.shipLoads,
      row.trainLoads,
      row.speed,
      row.ship,
      row.train,
      row.vehicle,
      row.own,
    )
    const common = {
      taskId: task.id,
      siteId: site.id,
      siteLabel: site.label,
      wx: site.wx,
      wy: site.wy,
      arriveSec: row.arriveSec,
      estimate: task.estimate,
      item: task.item,
      units: task.units,
      dependsOn: task.dependsOn,
    }
    if (merged) {
      steps.push({
        ...common,
        action: 'produce',
        title: text.title,
        detail: text.detail,
        workSec: row.workSec,
        waitSec: next.waitSec,
        phase: next.phase,
        phaseBreak: next.phaseBreak,
      })
      r++
      continue
    }
    const action: StepAction =
      row.event.type === 'submit'
        ? 'start'
        : row.event.type === 'collect'
          ? 'collect'
          : row.event.type
    steps.push({
      ...common,
      action,
      title:
        action === 'start'
          ? `Start: ${text.title.toLowerCase()}`
          : action === 'collect'
            ? `Collect ${task.item}`
            : text.title,
      detail: action === 'collect' ? '' : text.detail,
      workSec: row.workSec,
      waitSec: row.waitSec,
      phase: row.phase,
      phaseBreak: row.phaseBreak,
    })
  }

  for (const task of unplaced) {
    const text = describe(task)
    steps.push({
      taskId: task.id,
      action: task.kind === 'produce' ? 'produce' : task.kind,
      title: text.title,
      detail: unplacedDetail(failed.get(task.id), task.site.label),
      siteId: null,
      siteLabel: task.site.label,
      wx: null,
      wy: null,
      arriveSec: 0,
      workSec: 0,
      waitSec: 0,
      phase: current.final.phase,
      phaseBreak: false,
      estimate: task.estimate,
      item: task.item,
      units: task.units,
      dependsOn: task.dependsOn,
    })
  }

  addLeg(
    current.final.from,
    destination.id,
    current.final.travelSec,
    current.final.loads,
    current.final.shipLoads,
    current.final.trainLoads,
    current.final.speed,
    current.final.ship,
    current.final.train,
    current.final.vehicle,
    current.final.own,
  )
  const deliverText = describe(deliver)
  steps.push({
    taskId: deliver.id,
    action: 'deliver',
    title: deliverText.title,
    detail: '',
    siteId: destination.id,
    siteLabel: destination.label,
    wx: destination.wx,
    wy: destination.wy,
    arriveSec: current.activeSec,
    workSec: 0,
    waitSec: 0,
    phase: current.final.phase,
    phaseBreak: false,
    estimate: false,
    item: deliver.item,
    units: 0,
    dependsOn: deliver.dependsOn,
  })

  if (legs.some((l) => l.approximate)) {
    warnings.push(
      'Some legs are straight-line estimates because there is no road data there.',
    )
  }
  if (legs.some((l) => l.sea)) {
    warnings.push(
      `Some legs sail ${sea?.name ?? 'a ship'} between ports. A ship is assumed to be waiting at the port, and loading times are estimates.`,
    )
  }
  if (legs.some((l) => l.sea?.enemyCoast || l.own?.enemyCoast)) {
    warnings.push(
      'Some sea legs pass close to enemy-held coast. Turn on "Avoid enemy-held ground and coast" to keep ships away from it.',
    )
  }
  if (
    sea &&
    !shipTakesVehicle &&
    vehicleMask !== 0 &&
    legs.some((l) => l.sea)
  ) {
    warnings.push(shipRefusesVehicle(sea, drivenVehicle))
  }
  if (legs.some((l) => l.rail)) {
    warnings.push(
      `Some legs ride ${train?.name ?? 'a train'} between rail stations. A train is assumed to be waiting at the first station, and station times are estimates.`,
    )
  }
  if (legs.some((l) => l.rail?.approximate)) {
    warnings.push(
      'Some rail legs use straight rail links, so their times are estimates. Draw the track for exact times.',
    )
  }
  if (legs.some((l) => l.rail?.enemyGround)) {
    warnings.push(
      'Some rail legs run over enemy-held ground. Turn on "Avoid enemy-held ground and coast" to keep trains off it.',
    )
  }
  if (
    train &&
    !trainTakesVehicle &&
    vehicleMask !== 0 &&
    legs.some((l) => l.rail)
  ) {
    const name = drivenVehicle?.name ?? 'The vehicle'
    warnings.push(
      `${name} does not fit on a flatbed car (it takes Medium or Large shippables), so it is driven once it is built.`,
    )
  }
  if (legs.some((l) => l.loads > 1 && !l.own)) {
    warnings.push(
      `Some legs carry more than one ${transport.name} load and are driven several times.`,
    )
  }
  const cargo = deliver.inputs.length > 1
  if (own && legs.some((l) => l.own)) {
    const multi = legs.some((l) => l.own && l.loads > 1)
    warnings.push(
      own.mode === 'sail'
        ? `${own.vehicle} sails itself from where it is built${cargo ? ', with the supplies in its hold' : ''}, and no ship or truck goes with it.${
            own.speedEstimate
              ? ` Its speed on water is not in the data, so ${own.speed} m/s is assumed.`
              : ''
          }`
        : `${own.vehicle} drives itself once it is ready${cargo ? `, carrying the supplies in its ${own.slots} slots` : ''}: the ${transport.name} you start with is only needed until then, and no ship or train takes it.`,
    )
    if (multi) {
      warnings.push(
        `${own.vehicle} cannot take all the supplies at once, so some of its legs are ${own.mode === 'sail' ? 'sailed' : 'driven'} several times.`,
      )
    }
  }
  if (own?.mode === 'drive' && own.slots === 0 && cargo) {
    warnings.push(
      `${own.vehicle} has no cargo slots, so the ${transport.name} carries the supplies alongside it.`,
    )
  }
  if (placed.some((t) => t.kind === 'produce')) {
    warnings.push('Production queues are assumed to be empty.')
  }

  return {
    ok: true,
    complete: missing.length === 0 && unplaced.length === 0,
    noLandRoute,
    steps,
    legs,
    totals: {
      activeSec: current.activeSec,
      elapsedSec: current.elapsedSec,
      travelSec: current.travelSec,
      sailSec: sailTotal,
      railSec: railTotal,
      workSec: current.workSec,
      waitSec: current.waitSec,
      metres,
      phases: current.final.phase,
    },
    sequentialActiveSec: sequential.activeSec,
    warnings,
    missing,
    missingKinds: [...problems],
  }
}

/** Step text for a task the run could not place, by why it failed. */
function unplacedDetail(why: MissingKind | undefined, label: string): string {
  switch (why) {
    case 'enemy-ground':
      return `Not on the route: every ${label} is on enemy-held ground.`
    case 'none-on-map':
      return `Not on the route: no friendly ${label} on the map.`
    case 'needs-pin':
      return `Not on the route: needs a pinned site with ${label}.`
    default:
      return `Not on the route: no ${label} can reach the destination.`
  }
}

/** Why the ship leaves the delivered vehicle to be driven, naming the vehicle. */
function shipRefusesVehicle(
  ship: Vessel,
  vehicle: Pick<VehicleRow, 'name' | 'shippableSize'> | null,
): string {
  const name = vehicle?.name ?? 'the vehicle'
  const sizes = carriedSizes(ship.type)
  const why =
    sizes.length === 0
      ? `${ship.name} cannot carry vehicles`
      : !vehicle?.shippableSize
        ? `${name} has no known shippable size, so ${ship.name} does not carry it`
        : `${ship.name} only carries ${sizes.join(' or ')} vehicles and ${name} is ${vehicle.shippableSize}`
  return `${why[0].toUpperCase()}${why.slice(1)}, so ${name} is driven once it is built.`
}
