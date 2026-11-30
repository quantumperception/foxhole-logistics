// Route options: the same run done another way (another truck, another ship, or without
// ships), and the recommendation of which one to switch to. Pure: the caller plans each
// option, this module chooses which to plan and ranks the results.

import type { LogiPlan, Transport } from './plan-run'
import type { Vessel } from './vessels'

export interface RouteChoice {
  transportName: string
  /** Null: no ships, every leg by road. */
  shipName: string | null
}

export interface RouteOption extends RouteChoice {
  id: string
  label: string
  ok: boolean
  complete: boolean
  activeSec: number
  elapsedSec: number
  /** Seconds on ships and at ports. */
  sailSec: number
  /** Most truck loads on any leg. */
  loads: number
  enemyCoast: boolean
  /** Null when no deadline was asked for. */
  meetsDeadline: boolean | null
  /** The plan being shown. */
  current: boolean
}

export interface Recommendation {
  optionId: string
  reason: string
  /** Active time saved against the current plan; can be negative when the reason is not speed. */
  savesSec: number
}

/** Shown when safe mode leaves no route: what allowing enemy ground would give. */
export interface UnsafeInfo {
  ok: boolean
  complete: boolean
  activeSec: number
}

/** Switching is only suggested for a saving at least this large. */
export const MIN_SAVING_SEC = 60
/** At most this many options are planned, the current one included. */
export const MAX_OPTIONS = 10

export const optionId = (c: RouteChoice) =>
  `${c.transportName}|${c.shipName ?? 'land'}`

export function optionLabel(c: RouteChoice): string {
  return c.shipName
    ? `${c.transportName} + ${c.shipName}`
    : `${c.transportName}, road only`
}

/**
 * The options worth planning besides the current one: every truck with and without the
 * current ship, then every other ship when the run sails or carries a vehicle.
 */
export function routeChoices(args: {
  current: RouteChoice
  transports: ReadonlyArray<Transport>
  ships: ReadonlyArray<Vessel>
  /** Whether there is water to sail at all. */
  seaAvailable: boolean
  /** Whether the current plan sails, or the run delivers a vehicle. */
  shipMatters: boolean
}): Array<RouteChoice> {
  const { current } = args
  const ship = current.shipName ?? args.ships.at(0)?.name ?? null
  const shipsToTry = args.seaAvailable && ship ? [ship, null] : [null]
  const out: Array<RouteChoice> = []
  const seen = new Set([optionId(current)])
  const push = (c: RouteChoice) => {
    const id = optionId(c)
    if (seen.has(id) || out.length >= MAX_OPTIONS - 1) return
    seen.add(id)
    out.push(c)
  }
  // The current truck first, so a cap never drops the simplest switch.
  for (const s of shipsToTry) {
    push({ transportName: current.transportName, shipName: s })
  }
  for (const t of args.transports) {
    for (const s of shipsToTry) push({ transportName: t.name, shipName: s })
  }
  if (args.seaAvailable && args.shipMatters) {
    for (const s of args.ships) {
      push({ transportName: current.transportName, shipName: s.name })
    }
  }
  return out
}

export function toRouteOption(
  choice: RouteChoice,
  plan: LogiPlan,
  deadlineSec: number | null,
  current: boolean,
): RouteOption {
  return {
    ...choice,
    id: optionId(choice),
    label: optionLabel(choice),
    ok: plan.ok,
    complete: plan.ok && plan.complete,
    activeSec: plan.totals.activeSec,
    elapsedSec: plan.totals.elapsedSec,
    sailSec: plan.totals.sailSec ?? 0,
    loads: plan.legs.reduce((m, l) => Math.max(m, l.loads), 1),
    enemyCoast: plan.legs.some((l) => l.sea?.enemyCoast === true),
    meetsDeadline:
      deadlineSec === null
        ? null
        : plan.ok && plan.complete && plan.totals.elapsedSec <= deadlineSec,
    current,
  }
}

/** Complete beats incomplete, then meeting the deadline, then less active time. */
function tier(o: RouteOption): number {
  return (o.complete ? 0 : 2) + (o.meetsDeadline === false ? 1 : 0)
}

/**
 * An option that may sail but never does is the same plan as its road-only twin. Keep one:
 * the ship-allowed one, relabelled, so choosing it leaves ships on for re-plans; but keep
 * the road-only twin instead when that is the plan being shown.
 */
export function collapseUnusedShips(
  options: ReadonlyArray<RouteOption>,
): Array<RouteOption> {
  const drop = new Set<string>()
  const relabel = new Set<string>()
  for (const o of options) {
    if (o.shipName === null || o.sailSec > 0 || !o.ok) continue
    const twin = options.find(
      (t) =>
        t.shipName === null &&
        t.transportName === o.transportName &&
        t.ok &&
        Math.abs(t.activeSec - o.activeSec) < 1,
    )
    if (!twin) continue
    if (twin.current) {
      drop.add(o.id)
    } else {
      drop.add(twin.id)
      relabel.add(o.id)
    }
  }
  return options
    .filter((o) => !drop.has(o.id))
    .map((o) =>
      relabel.has(o.id) ? { ...o, label: `${o.transportName}, by road` } : o,
    )
}

/** Options from best to worst, as the recommendation sees them. */
export function rankOptions(
  options: ReadonlyArray<RouteOption>,
): Array<RouteOption> {
  const usable = options.filter((o) => o.ok)
  const byTime = [...usable].sort(
    (a, b) => tier(a) - tier(b) || a.activeSec - b.activeSec,
  )
  const lead = byTime.at(0)
  if (!lead) return []
  // Near-ties: within a minute of the fastest, safer and fewer loads win.
  const close = byTime.filter(
    (o) =>
      tier(o) === tier(lead) && o.activeSec - lead.activeSec < MIN_SAVING_SEC,
  )
  close.sort(
    (a, b) =>
      Number(a.enemyCoast) - Number(b.enemyCoast) ||
      a.loads - b.loads ||
      a.activeSec - b.activeSec,
  )
  const rest = byTime.filter((o) => !close.includes(o))
  return [...close, ...rest]
}

export function recommend(
  options: ReadonlyArray<RouteOption>,
): Recommendation | null {
  const current = options.find((o) => o.current)
  const best = rankOptions(options).at(0)
  if (!current || !best || best.id === current.id) return null
  const savesSec = current.ok ? current.activeSec - best.activeSec : 0
  if (!current.ok) {
    return {
      optionId: best.id,
      reason: `${best.label} finds a route.`,
      savesSec,
    }
  }
  if (!current.complete && best.complete) {
    return {
      optionId: best.id,
      reason: `${best.label} can do the whole run.`,
      savesSec,
    }
  }
  if (current.meetsDeadline === false && best.meetsDeadline === true) {
    return {
      optionId: best.id,
      reason: `${best.label} meets your deadline.`,
      savesSec,
    }
  }
  if (tier(best) === tier(current) && savesSec >= MIN_SAVING_SEC) {
    return {
      optionId: best.id,
      reason: `${best.label} is faster.`,
      savesSec,
    }
  }
  return null
}
