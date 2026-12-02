// Run planner: what to deliver, with what, and the resulting step list.

import {
  Anchor,
  Car,
  ChevronDown,
  Ship,
  TrainFront,
  Truck,
  Waves,
} from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { SidebarActions } from '../layout/ActionBar'
import { settingsStore, useSettings } from '../settings'
import { uiPrefsStore, useUiPref } from '../ui-prefs'
import { Button, Notice, SectionTitle, inputClass } from '../ui'
import { plannerDraftStore, usePlannerDraft } from './planner-draft'
import type { PlannerDraft } from './planner-draft'
import { ItemDetails, ItemIcon, ItemPicker } from './ItemPicker'
import { VehicleDetails, VehiclePicker } from './VehiclePicker'
import { RecommendationBanner, RouteOptions } from './RouteOptions'
import { RouteTimeline } from './RouteTimeline'
import type { SavedRun } from '../data/user-data'
import { buildItemOptions } from '#/shared/planner/item-options'
import { transportOptions } from '#/shared/planner/plan-entry'
import { carriedSizes } from '#/shared/planner/shippable'
import {
  MAX_TRAIN_CARS,
  MIN_TRAIN_CARS,
  clampCars,
} from '#/shared/planner/trains'
import { formatDistance, formatDuration } from '#/shared/planner/timing'
import { selfDelivery } from '#/shared/planner/self-delivery'
import { shipOptions } from '#/shared/planner/vessels'
import { buildVehicleOptions } from '#/shared/planner/vehicle-options'
import type { ItemOption } from '#/shared/planner/item-options'
import type { PlanResponse } from '#/shared/planner/plan-entry'
import type { MissingKind, PlanLeg } from '#/shared/planner/plan-run'
import type { RouteChoice } from '#/shared/planner/route-options'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type {
  Faction,
  RunGoal,
  SupplyLine,
} from '#/shared/planner/requirements'
import type { SelfDelivery } from '#/shared/planner/self-delivery'
import type { GatherMethod } from '#/shared/planner/timing'
import type { ItemNameRow } from '#/shared/stockpile/types'

export interface RunCore {
  goal: RunGoal
  transportName: string
  /** Sail between ports when that is quicker or the only way. */
  useSea: boolean
  /** The ship to sail; empty for the default ship. */
  shipName: string
  /** Ride trains on the user's rail links when quicker or the only way. */
  useRail: boolean
  /** Flatbed cars the train pulls. */
  trainCars: number
  /** Vehicle runs: the vehicle drives itself once it exists. Ships always sail themselves. */
  selfDeliver: boolean
  /** 'force' compares route options even for a large run. */
  compare?: 'auto' | 'force'
  craftFromScratch: boolean
  /** Only move goods that already exist: no gathering or production. */
  stockOnly: boolean
  /** Minutes until the goods are needed, or null for no deadline. */
  deadlineMin: number | null
}

interface Props {
  data: RecipeData
  /** Item names, categories, descriptions and icons. */
  catalog: ReadonlyArray<ItemNameRow>
  faction: Faction
  destinationLabel: string | null
  hasStart: boolean
  onClearStart: () => void
  busy: boolean
  error: string | null
  onPlan: (core: RunCore) => void
  run: SavedRun | null
  runSaved: boolean
  onToggleStep: (taskId: string) => void
  onSaveRun: () => void
  /** Plan the steps not ticked off again, optionally with another route option. */
  onReplan: (
    change?: Partial<
      Pick<
        RunCore,
        'transportName' | 'useSea' | 'shipName' | 'useRail' | 'compare'
      >
    >,
  ) => void
  onCloseRun: () => void
  onHighlight: (stepIndex: number | null) => void
  /** Display name of the bridge at a point stored on a leg. */
  bridgeName: (point: [number, number]) => string
  /** Whether the user has any rail links in this war. */
  hasRail: boolean
  /** Why the open run's route no longer works (destroyed bridge, broken rail link). */
  routeIssues: ReadonlyArray<string>
  /** Send a leg dragged onto other roads back to the quickest ones. */
  onResetRoads: (leg: PlanLeg) => void
}

function Toggle(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-300">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  )
}

function Totals(props: { plan: PlanResponse }) {
  const t = props.plan.totals
  const saved = props.plan.sequentialActiveSec - t.activeSec
  const sail = t.sailSec ?? 0
  const rail = t.railSec ?? 0
  const ship = props.plan.ship
  const train = props.plan.train
  const own = props.plan.selfDelivery
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
      <div className="text-ink-400">Active time</div>
      <div className="text-right font-semibold text-ink-50">
        {formatDuration(t.activeSec)}
      </div>
      {t.phases > 1 && (
        <>
          <div className="text-ink-400">Elapsed, with waits</div>
          <div className="text-right text-ink-200">
            {formatDuration(t.elapsedSec)}
          </div>
        </>
      )}
      <div className="text-ink-400">Driving</div>
      <div className="text-right text-ink-200">
        {formatDuration(t.travelSec - sail - rail)} · {formatDistance(t.metres)}
      </div>
      {sail > 0 && (
        <>
          <div className="text-ink-400">Sailing and port loading</div>
          <div className="text-right text-teal-200">{formatDuration(sail)}</div>
        </>
      )}
      {rail > 0 && (
        <>
          <div className="text-ink-400">Train and station loading</div>
          <div className="text-right text-orange-200">
            {formatDuration(rail)}
          </div>
        </>
      )}
      <div className="text-ink-400">Gathering and loading</div>
      <div className="text-right text-ink-200">{formatDuration(t.workSec)}</div>
      <div className="text-ink-400">Waiting on timers</div>
      <div className="text-right text-ink-200">{formatDuration(t.waitSec)}</div>
      <div className="text-ink-400">Transport</div>
      <div className="text-right text-ink-200">
        {props.plan.transport.name} ({props.plan.transport.slots} slots)
      </div>
      {own && props.plan.legs.some((l) => l.own) && (
        <>
          <div className="text-ink-400">Then</div>
          <div className="text-right text-ink-200">
            {own.vehicle} {own.mode === 'sail' ? 'sails' : 'drives'} itself (
            {own.slots} slots)
          </div>
        </>
      )}
      {ship && sail > 0 && (
        <>
          <div className="text-ink-400">Ship</div>
          <div className="text-right text-ink-200">
            {ship.name} ({ship.slots} slots)
          </div>
        </>
      )}
      {train && rail > 0 && (
        <>
          <div className="text-ink-400">Train</div>
          <div className="text-right text-ink-200">{train.name}</div>
        </>
      )}
      {saved > 1 && (
        <div className="col-span-2 text-emerald-300">
          Working during timers saves {formatDuration(saved)}.
        </div>
      )}
    </div>
  )
}

function DeadlineNotice(props: { plan: PlanResponse }) {
  const d = props.plan.deadline
  if (!d) return null
  if (d.met) {
    return (
      <Notice tone="info">
        Fits your deadline: {formatDuration(d.elapsedSec)} of{' '}
        {formatDuration(d.limitSec)}.
      </Notice>
    )
  }
  return (
    <Notice tone="warn">
      {props.plan.complete
        ? `Misses your ${formatDuration(d.limitSec)} deadline by ${formatDuration(d.overBySec)} (${formatDuration(d.elapsedSec)} in total).`
        : `Cannot be done within ${formatDuration(d.limitSec)}.`}
      {d.productionItems.length > 0 && (
        <div className="mt-1">
          Not available from stock, so it has to be made:{' '}
          {d.productionItems.join(', ')}. Import stockpiles that hold these, or
          ask for a smaller or different delivery.
        </div>
      )}
    </Notice>
  )
}

/** The bridges a leg drives over, so the user can check they still stand. */
function LegBridges(props: {
  leg: PlanLeg
  bridgeName: (point: [number, number]) => string
}) {
  const bridges = props.leg.bridges ?? []
  if (bridges.length === 0) return null
  return (
    <div className="flex items-center gap-1 pb-0.5 pl-7 text-[11px] text-ink-500">
      <Waves className="size-3 text-sky-300/80" />
      Crosses {bridges.map(props.bridgeName).join(', ')}
    </div>
  )
}

/** How the route reaches a step: a truck, or truck, ship and truck between two ports. */
function LegLine(props: {
  leg: PlanLeg
  /** Present while the leg's dragged roads can be reset. */
  onResetRoads?: (leg: PlanLeg) => void
}) {
  const { leg } = props
  if (leg.own) return <OwnLegLine leg={leg} onResetRoads={props.onResetRoads} />
  if (leg.rail && (leg.railSec ?? 0) > 0) return <RailLegLine leg={leg} />
  const sea = leg.sea
  const sail = leg.sailSec ?? 0
  const loads = leg.loads > 1 ? ` · ${leg.loads} loads` : ''
  if (!sea || sail === 0) {
    return (
      <div className="flex items-center gap-1 py-0.5 pl-7 text-[11px] text-ink-500">
        <Truck className="size-3 text-sky-400/80" />
        {formatDistance(leg.metres)} · {formatDuration(leg.travelSec)}
        {loads}
        {leg.approximate ? ' · estimate, no road data' : ''}
        {leg.vias && (
          <>
            <span>· your roads</span>
            {props.onResetRoads && (
              <button
                type="button"
                className="text-sky-300 hover:text-sky-200 hover:underline"
                onClick={() => props.onResetRoads?.(leg)}
              >
                Reset
              </button>
            )}
          </>
        )}
      </div>
    )
  }
  const land = (leg.segments ?? []).filter((s) => s.mode === 'land')
  const landMetres = land.reduce((m, s) => m + s.metres, 0)
  const landOnly = sea.landOnlySec
  const vsRoad =
    landOnly === undefined
      ? ''
      : landOnly === null
        ? 'only way: no road'
        : landOnly - leg.travelSec >= 60
          ? `saves ${formatDuration(landOnly - leg.travelSec)} vs road`
          : ''
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 py-0.5 pl-7 text-[11px] text-ink-500">
      <Truck className="size-3 text-sky-400/80" />
      {formatDistance(landMetres)} · {formatDuration(leg.travelSec - sail)}
      {loads}
      <span className="text-ink-600">→</span>
      <Anchor className="size-3 text-teal-300" />
      <span className="text-teal-200/90">{sea.fromPort}</span>
      <span className="text-ink-600">→</span>
      <Ship className="size-3 text-teal-300" />
      <span className="text-teal-200/90">
        {sea.ship} · {formatDuration(sail)}
        {sea.loads > 1 ? ` · ${sea.loads} ship loads` : ''}
      </span>
      <span className="text-ink-600">→</span>
      <Anchor className="size-3 text-teal-300" />
      <span className="text-teal-200/90">{sea.toPort}</span>
      {sea.enemyCoast && (
        <span className="text-amber-300">· passes enemy coast</span>
      )}
      {vsRoad && <span className="text-emerald-300/90">· {vsRoad}</span>}
    </div>
  )
}

/** The delivered vehicle driving or sailing itself, with the cargo aboard. */
function OwnLegLine(props: {
  leg: PlanLeg
  onResetRoads?: (leg: PlanLeg) => void
}) {
  const { leg } = props
  const own = leg.own!
  const sail = own.mode === 'sail'
  const Icon = sail ? Ship : Car
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 py-0.5 pl-7 text-[11px] text-ink-500">
      <Icon
        className={`size-3 ${sail ? 'text-teal-300' : 'text-emerald-300'}`}
      />
      <span className={sail ? 'text-teal-200/90' : 'text-emerald-200/90'}>
        {own.vehicle} {sail ? 'sails' : 'drives'} itself
      </span>
      · {formatDistance(leg.metres)} · {formatDuration(leg.travelSec)}
      {leg.loads > 1 ? ` · ${leg.loads} trips` : ''}
      {leg.approximate ? ' · estimate, no road data' : ''}
      {own.enemyCoast && (
        <span className="text-amber-300">· passes enemy coast</span>
      )}
      {leg.vias && (
        <>
          <span>· your roads</span>
          {props.onResetRoads && (
            <button
              type="button"
              className="text-sky-300 hover:text-sky-200 hover:underline"
              onClick={() => props.onResetRoads?.(leg)}
            >
              Reset
            </button>
          )}
        </>
      )}
    </div>
  )
}

/** Truck, train between two stations, truck. */
function RailLegLine(props: { leg: PlanLeg }) {
  const { leg } = props
  const rail = leg.rail!
  const railSec = leg.railSec ?? 0
  const land = (leg.segments ?? []).filter((s) => s.mode === 'land')
  const landMetres = land.reduce((m, s) => m + s.metres, 0)
  const loads = leg.loads > 1 ? ` · ${leg.loads} loads` : ''
  const vsRoad =
    rail.landOnlySec === null
      ? 'only way: no road'
      : rail.landOnlySec - leg.travelSec >= 60
        ? `saves ${formatDuration(rail.landOnlySec - leg.travelSec)} vs road`
        : ''
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 py-0.5 pl-7 text-[11px] text-ink-500">
      <Truck className="size-3 text-sky-400/80" />
      {formatDistance(landMetres)} · {formatDuration(leg.travelSec - railSec)}
      {loads}
      <span className="text-ink-600">→</span>
      <TrainFront className="size-3 text-orange-300" />
      <span className="text-orange-200/90">
        {rail.fromStation} → {rail.toStation} · {formatDuration(railSec)}
        {` · ${rail.cars} car${rail.cars === 1 ? '' : 's'}`}
        {rail.loads > 1 ? ` · ${rail.loads} train loads` : ''}
        {rail.approximate ? ' · estimate' : ''}
      </span>
      {rail.enemyGround && (
        <span className="text-amber-300">· enemy ground</span>
      )}
      {vsRoad && <span className="text-emerald-300/90">· {vsRoad}</span>}
      {rail.vehicle && (
        <div className="w-full text-ink-400">
          Package {rail.vehicle} (E → Package; full health, not muddy), crane it
          onto a flatbed car, and unpack it at {rail.toStation}.
        </div>
      )}
    </div>
  )
}

function StepList(props: {
  run: SavedRun
  onToggle: (taskId: string) => void
  onHighlight: (stepIndex: number | null) => void
  bridgeName: (point: [number, number]) => string
  onResetRoads?: (leg: PlanLeg) => void
}) {
  const { plan } = props.run
  const done = new Set(props.run.done)
  const legByStep = new Map(plan.legs.map((l) => [l.toStep, l]))
  return (
    <ol className="space-y-1">
      {plan.steps.map((step, i) => {
        const leg = legByStep.get(i)
        const isDone = done.has(step.taskId)
        const timing = [
          step.workSec > 0 ? `${formatDuration(step.workSec)} work` : '',
          step.waitSec > 0 && !step.phaseBreak
            ? `${formatDuration(step.waitSec)} wait`
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <li key={`${step.taskId}-${step.action}`}>
            {leg && <LegLine leg={leg} onResetRoads={props.onResetRoads} />}
            {leg && <LegBridges leg={leg} bridgeName={props.bridgeName} />}
            <label
              onMouseEnter={() => props.onHighlight(i)}
              onMouseLeave={() => props.onHighlight(null)}
              className={`flex cursor-pointer gap-2 rounded border px-2 py-1.5 text-xs ${
                step.siteId === null
                  ? 'border-amber-500/40 bg-amber-950/30'
                  : 'border-ink-800 bg-ink-950/60 hover:border-ink-600'
              }`}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={isDone}
                onChange={() => props.onToggle(step.taskId)}
                aria-label={`Step ${i + 1} done`}
              />
              <div className={`min-w-0 ${isDone ? 'opacity-50' : ''}`}>
                <div className="font-medium text-ink-100">
                  {i + 1}. {step.title}
                </div>
                <div className="text-ink-400">
                  {step.siteId === null ? 'Needs: ' : 'At '}
                  {step.siteLabel}
                </div>
                {step.detail && (
                  <div className="text-ink-500">{step.detail}</div>
                )}
                {timing && (
                  <div className="text-ink-500">
                    {timing}
                    {step.estimate ? ' (estimate)' : ''}
                  </div>
                )}
              </div>
            </label>
            {step.phaseBreak && (
              <div className="my-1 rounded border border-dashed border-violet-500/50 px-2 py-1 text-[11px] text-violet-200">
                Phase break: the order takes {formatDuration(step.waitSec)}.
                Come back and continue from here.
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** The usage loop, open until the first complete plan. */
function HowItWorks() {
  const { plannedOnce } = useSettings()
  return (
    <details
      open={!plannedOnce}
      className="rounded-sm border border-ink-700 bg-ink-800/60 px-2 py-1.5 text-xs leading-snug text-ink-300"
    >
      <summary className="cursor-pointer text-ink-100">How it works</summary>
      <ol className="mt-1.5 list-decimal space-y-1 pl-4">
        <li>Pick your faction at the top.</li>
        <li>
          Click a base or pinned site on the map, then press{' '}
          <span className="text-ink-100">Deliver here</span> (or right-click
          it).
        </li>
        <li>
          Add supplies or choose a vehicle (it can carry supplies and drive
          itself), and pick your truck.
        </li>
        <li>
          Press <span className="text-ink-100">Plan run</span>, then follow the
          steps and tick them off. Re-plan if the front moves.
        </li>
      </ol>
      <p className="mt-1.5 text-ink-400">
        Refineries, factories and resource fields come from the live map, and
        only your side&apos;s are used. Fields on enemy-held ground are skipped.
        Pin a site only for your own facilities, docks and rail stations.
      </p>
    </details>
  )
}

/** What the user can do about each kind of gap in a plan. */
const MISSING_HINTS: Record<MissingKind, string> = {
  'unreachable-destination':
    'Pick a base that sits on a road as the destination. Islands need a Seaport or a pinned dock.',
  'enemy-ground':
    'Import a stockpile that holds the resource, or wait until the ground is retaken.',
  'no-route':
    'Turn off "Avoid enemy-held ground and coast" to see whether the route only fails on enemy ground, and check for blocked roads or destroyed bridges on the map.',
  'none-on-map':
    'Your side holds none of these right now; import a stockpile that has the item instead.',
  'needs-pin':
    'This item is made at a player-built facility: right-click its spot on the map, choose "Pin a site here" and tick what it has.',
}

function MissingHints(props: { kinds: ReadonlyArray<MissingKind> }) {
  if (props.kinds.length === 0) return null
  return (
    <div className="mt-1.5 border-t border-amber-500/30 pt-1.5">
      <div className="font-medium">What to do</div>
      <ul className="mt-0.5 list-disc pl-4">
        {props.kinds.map((k) => (
          <li key={k}>{MISSING_HINTS[k]}</li>
        ))}
      </ul>
    </div>
  )
}

/** Pick items and crate counts: a supplies run's list, or a vehicle's cargo. */
function SupplyEditor(props: {
  options: ReadonlyArray<ItemOption>
  optionByName: ReadonlyMap<string, ItemOption>
  draft: PlannerDraft
  set: (p: Partial<PlannerDraft>) => void
  items: ReadonlyArray<SupplyLine>
  onItemsChange: (items: Array<SupplyLine>) => void
  addLabel: string
}) {
  const { draft, set, items } = props
  const selected = draft.selectedItem
    ? (props.optionByName.get(draft.selectedItem) ?? null)
    : null
  const add = () => {
    const crates = Math.floor(Number(draft.cratesInput))
    if (!selected || !(crates > 0)) return
    const existing = items.find((p) => p.item === selected.name)
    props.onItemsChange([
      ...items.filter((p) => p.item !== selected.name),
      { item: selected.name, crates: crates + (existing?.crates ?? 0) },
    ])
  }
  return (
    <div className="space-y-2">
      <ItemPicker
        options={props.options}
        selected={draft.selectedItem}
        onSelect={(name) => set({ selectedItem: name })}
        query={draft.query}
        onQueryChange={(query) => set({ query })}
        category={draft.category}
        onCategoryChange={(category) => set({ category })}
      />
      {selected ? (
        <ItemDetails option={selected} />
      ) : (
        <div className="text-xs text-ink-500">
          Pick an item above to see what it is and what it costs.
        </div>
      )}
      <div className="flex items-center gap-1">
        <label className="flex flex-1 items-center gap-2 text-xs text-ink-300">
          Crates
          <input
            className={`${inputClass} !w-20`}
            type="number"
            min={1}
            aria-label="Crates"
            value={draft.cratesInput}
            onChange={(e) => set({ cratesInput: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
        </label>
        <Button onClick={add} disabled={!selected}>
          {props.addLabel}
        </Button>
      </div>
      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map((it) => (
            <li
              key={it.item}
              className="flex items-center justify-between rounded bg-ink-950/60 px-2 py-1 text-xs"
            >
              <span className="flex min-w-0 items-center gap-2">
                <ItemIcon
                  icon={props.optionByName.get(it.item)?.icon ?? null}
                  name={it.item}
                  size={24}
                />
                <span className="truncate">
                  {it.crates} crate{it.crates === 1 ? '' : 's'} · {it.item}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Remove ${it.item}`}
                className="text-ink-500 hover:text-red-300"
                onClick={() =>
                  props.onItemsChange(items.filter((p) => p.item !== it.item))
                }
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Whether the vehicle takes itself (and its cargo) to the destination once it exists. */
function SelfDeliveryChoice(props: {
  vehicle: string
  own: SelfDelivery | null
  checked: boolean
  onChange: (v: boolean) => void
  cargoCrates: number
}) {
  const { own, vehicle, cargoCrates } = props
  if (!own) {
    return (
      <div className="text-xs text-ink-500">
        {vehicle} cannot drive itself on roads, so it travels with the truck.
      </div>
    )
  }
  const room =
    own.slots === 0
      ? own.mode === 'sail'
        ? 'It has no cargo hold, so it cannot take supplies.'
        : 'It has no cargo slots, so the truck carries any supplies alongside it.'
      : cargoCrates > own.slots
        ? `${cargoCrates} crates is more than its ${own.slots} slots, so some legs take several trips.`
        : `It carries ${own.slots} slots${cargoCrates > 0 ? `; ${cargoCrates} are loaded` : ''}.`
  if (own.mode === 'sail') {
    return (
      <div className="flex gap-2 text-xs text-ink-300">
        <Ship className="mt-0.5 size-3.5 shrink-0 text-teal-300" />
        <div>
          Sails itself from where it is built to the destination: no truck or
          ship goes with it, and the destination must be on the water.{' '}
          <span className="text-ink-400">
            {room}
            {own.speedEstimate
              ? ` Its speed is not in the data, so ${own.speed} m/s is assumed.`
              : ''}
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-0.5">
      <Toggle
        label="Drive it there itself: the truck is only needed until it is ready"
        checked={props.checked}
        onChange={props.onChange}
      />
      <div className="pl-5 text-xs text-ink-400">
        {props.checked
          ? `${room} It goes by road only, never on a ship or train.`
          : 'Off: a truck hauls the supplies, and the vehicle keeps pace with it.'}
      </div>
    </div>
  )
}

export function PlannerPanel(props: Props) {
  const { data, faction } = props
  const settings = useSettings()
  const firstComplete = props.run?.plan.complete === true
  useEffect(() => {
    if (firstComplete && !settingsStore.get().plannedOnce) {
      settingsStore.patch({ plannedOnce: true })
    }
  }, [firstComplete])
  const optionsOpen = useUiPref('plannerOptionsOpen')
  // The draft lives outside the component, so switching tabs or reloading keeps it.
  const draft = usePlannerDraft(faction)
  const set = (p: Partial<PlannerDraft>) => plannerDraftStore.patch(faction, p)
  const {
    mode,
    items,
    cargo,
    vehicle,
    transportName,
    craftFromScratch,
    stockOnly,
    deadlineInput,
  } = draft
  const deadlineMin = Number(deadlineInput) > 0 ? Number(deadlineInput) : null

  const itemOptions = useMemo(
    () => buildItemOptions(data, props.catalog, faction),
    [data, props.catalog, faction],
  )
  const optionByName = useMemo(
    () => new Map(itemOptions.map((o) => [o.name, o])),
    [itemOptions],
  )
  const vehicleOptions = useMemo(
    () => buildVehicleOptions(data, props.catalog, faction),
    [data, props.catalog, faction],
  )
  const selectedVehicle = vehicle
    ? (vehicleOptions.find((v) => v.name === vehicle) ?? null)
    : null
  const own = useMemo(() => {
    const row = data.vehicles.find((v) => v.name === selectedVehicle?.name)
    return row ? selfDelivery(row) : null
  }, [data, selectedVehicle?.name])
  /** Whether the vehicle moves itself on this run: ships always, others when asked. */
  const selfDelivers =
    own !== null && (own.mode === 'sail' || draft.selfDeliver)
  const transports = useMemo(
    () => transportOptions(data, faction),
    [data, faction],
  )
  const transport = transports.some((t) => t.name === transportName)
    ? transportName
    : (transports[0]?.name ?? '')
  const ships = useMemo(() => shipOptions(data, faction), [data, faction])
  const ship = ships.some((s) => s.name === settings.defaultShipName)
    ? settings.defaultShipName
    : (ships[0]?.name ?? '')

  // One line for the collapsed transport and options section.
  const optionsSummary = [
    transport,
    settings.defaultUseSea && ship ? `ships (${ship})` : null,
    props.hasRail && settings.defaultUseRail ? 'trains' : null,
    settings.safeRoutesOnly ? 'safe routes' : 'any ground',
    mode === 'vehicle' && selfDelivers
      ? own.mode === 'sail'
        ? 'sails itself'
        : 'drives itself'
      : null,
    deadlineMin !== null ? `within ${deadlineMin} min` : null,
    stockOnly ? 'stock only' : craftFromScratch ? 'from scratch' : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const goal: RunGoal | null =
    mode === 'vehicle'
      ? selectedVehicle
        ? {
            kind: 'vehicle',
            vehicle: selectedVehicle.name,
            ...(cargo.length > 0 ? { cargo } : {}),
          }
        : null
      : items.length > 0
        ? { kind: 'supplies', items }
        : null
  const blocker = !props.destinationLabel
    ? 'Select a base or pinned site on the map as the destination.'
    : !goal
      ? mode === 'vehicle'
        ? 'Choose a vehicle to deliver.'
        : 'Add at least one item to deliver.'
      : null

  if (props.run) {
    const { run } = props
    const { plan } = run
    const useChoice = (c: RouteChoice) =>
      props.onReplan({
        transportName: c.transportName,
        useSea: c.shipName !== null,
        shipName: c.shipName ?? run.shipName ?? '',
        useRail: c.rail === true,
      })
    return (
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-ink-50">{run.name}</div>
            <div className="text-xs text-ink-400">
              To {run.destinationLabel}
              {plan.usedStockpiles ? ' · uses your stockpiles' : ''}
            </div>
          </div>
        </div>
        {!plan.complete && (
          <Notice tone="warn">
            This plan is incomplete:
            <ul className="mt-1 list-disc pl-4">
              {plan.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <MissingHints kinds={plan.missingKinds ?? []} />
          </Notice>
        )}
        {props.routeIssues.length > 0 && (
          <Notice tone="warn">
            This run&apos;s route no longer works:
            <ul className="mt-1 list-disc pl-4">
              {props.routeIssues.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <div className="mt-1">Re-plan the remaining steps below.</div>
          </Notice>
        )}
        <DeadlineNotice plan={plan} />
        <RecommendationBanner plan={plan} busy={props.busy} onUse={useChoice} />
        <Totals plan={plan} />
        <RouteTimeline plan={plan} onHighlight={props.onHighlight} />
        {!plan.hasRoads && (
          <Notice tone="info">
            No road data is installed, so every leg is a straight-line estimate.
          </Notice>
        )}
        <StepList
          run={run}
          onToggle={props.onToggleStep}
          onHighlight={props.onHighlight}
          bridgeName={props.bridgeName}
          onResetRoads={props.busy ? undefined : props.onResetRoads}
        />
        <RouteOptions
          plan={plan}
          busy={props.busy}
          onUse={useChoice}
          onCompare={() => props.onReplan({ compare: 'force' })}
        />
        {plan.warnings.length > 0 && (
          <Notice tone="info">
            <ul className="list-disc pl-4">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Notice>
        )}
        {props.error && <Notice tone="error">{props.error}</Notice>}
        <SidebarActions>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={props.routeIssues.length > 0 ? 'primary' : 'ghost'}
              onClick={() => props.onReplan()}
              disabled={props.busy}
              title="Plan the steps that are not ticked off, from the current map"
            >
              {props.busy ? 'Planning…' : 'Re-plan remaining steps'}
            </Button>
            {!props.runSaved && (
              <Button
                variant={props.routeIssues.length > 0 ? 'ghost' : 'primary'}
                onClick={props.onSaveRun}
              >
                Save run
              </Button>
            )}
            <span className="flex-1" />
            <Button onClick={props.onCloseRun}>Close</Button>
          </div>
        </SidebarActions>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <HowItWorks />
      <div className="text-xs text-ink-300">
        <span className="text-ink-500">Deliver to: </span>
        {props.destinationLabel ?? 'nothing selected'}
      </div>
      <div className="flex gap-1">
        {(['supplies', 'vehicle'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => set({ mode: m })}
            className={`flex-1 rounded border px-2 py-1 text-xs ${
              mode === m
                ? 'border-ink-500 bg-ink-700 text-ink-50'
                : 'border-ink-700 text-ink-400 hover:text-ink-200'
            }`}
          >
            {m === 'supplies' ? 'Supplies' : 'Vehicle'}
          </button>
        ))}
      </div>

      {mode === 'supplies' ? (
        <SupplyEditor
          options={itemOptions}
          optionByName={optionByName}
          draft={draft}
          set={set}
          items={items}
          onItemsChange={(next) => set({ items: next })}
          addLabel="Add to run"
        />
      ) : (
        <div className="space-y-2">
          <VehiclePicker
            options={vehicleOptions}
            selected={selectedVehicle?.name ?? null}
            onSelect={(name) => set({ vehicle: name })}
            query={draft.vehicleQuery}
            onQueryChange={(vehicleQuery) => set({ vehicleQuery })}
            category={draft.vehicleCategory}
            onCategoryChange={(vehicleCategory) => set({ vehicleCategory })}
          />
          {selectedVehicle ? (
            <>
              <VehicleDetails option={selectedVehicle} />
              <SelfDeliveryChoice
                vehicle={selectedVehicle.name}
                own={own}
                checked={draft.selfDeliver}
                onChange={(selfDeliver) => set({ selfDeliver })}
                cargoCrates={cargo.reduce((n, c) => n + c.crates, 0)}
              />
            </>
          ) : (
            <div className="text-xs text-ink-500">
              Pick a vehicle above to see what it is and what it costs.
            </div>
          )}
          <section className="space-y-1 pt-1">
            <SectionTitle>Loaded with (optional)</SectionTitle>
            <div className="text-xs text-ink-500">
              Supplies that arrive with the vehicle: a stocked vehicle run.
            </div>
            <SupplyEditor
              options={itemOptions}
              optionByName={optionByName}
              draft={draft}
              set={set}
              items={cargo}
              onItemsChange={(next) => set({ cargo: next })}
              addLabel="Load"
            />
          </section>
        </div>
      )}

      <section className="space-y-1">
        <button
          type="button"
          aria-expanded={optionsOpen}
          onClick={() =>
            uiPrefsStore.patch({ plannerOptionsOpen: !optionsOpen })
          }
          className="group flex w-full items-center gap-2 text-left"
        >
          <span className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400 group-hover:text-ink-200">
            Transport &amp; options
          </span>
          <span className="h-px flex-1 bg-ink-700/70" />
          <ChevronDown
            className={`size-3.5 text-ink-400 transition-transform ${optionsOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
        {!optionsOpen && (
          <button
            type="button"
            onClick={() => uiPrefsStore.patch({ plannerOptionsOpen: true })}
            className="block w-full truncate text-left text-xs text-ink-400 hover:text-ink-200"
          >
            {optionsSummary}
          </button>
        )}
      </section>
      {optionsOpen && (
        <>
          <div className="space-y-1">
            <SectionTitle>Hauled with</SectionTitle>
            <select
              className={inputClass}
              aria-label="Transport"
              value={transport}
              onChange={(e) => set({ transportName: e.target.value })}
            >
              {transports.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name} ({t.slots} slots)
                </option>
              ))}
            </select>
            <Toggle
              label="Use ships between ports when quicker or the only way"
              checked={settings.defaultUseSea}
              onChange={(v) => settingsStore.patch({ defaultUseSea: v })}
            />
            {settings.defaultUseSea && ships.length > 0 && (
              <label className="flex items-center gap-2 text-xs text-ink-300">
                Shipped with
                <select
                  className={`${inputClass} !w-auto flex-1`}
                  aria-label="Ship"
                  value={ship}
                  onChange={(e) =>
                    settingsStore.patch({ defaultShipName: e.target.value })
                  }
                >
                  {ships.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.slots} slots
                      {carriedSizes(s.type).length > 0
                        ? `, carries ${carriedSizes(s.type).join(' or ')} vehicles`
                        : ''}
                      )
                    </option>
                  ))}
                </select>
              </label>
            )}
            {props.hasRail && (
              <Toggle
                label="Use trains on your rail links when quicker or the only way"
                checked={settings.defaultUseRail}
                onChange={(v) => settingsStore.patch({ defaultUseRail: v })}
              />
            )}
            {props.hasRail && settings.defaultUseRail && (
              <label className="flex items-center gap-2 text-xs text-ink-300">
                Black Bolt pulling
                <input
                  className={`${inputClass} !w-16`}
                  type="number"
                  min={MIN_TRAIN_CARS}
                  max={MAX_TRAIN_CARS}
                  aria-label="Flatbed cars"
                  value={settings.defaultTrainCars}
                  onChange={(e) =>
                    settingsStore.patch({
                      defaultTrainCars: clampCars(Number(e.target.value)),
                    })
                  }
                />
                flatbed cars (60 crates or one vehicle each)
              </label>
            )}
          </div>

          <div className="space-y-1">
            <SectionTitle>Options</SectionTitle>
            <label className="flex items-center gap-2 text-xs text-ink-300">
              Gather with
              <select
                className={`${inputClass} !w-auto`}
                value={settings.gatherMethod}
                onChange={(e) =>
                  settingsStore.patch({
                    gatherMethod: e.target.value as GatherMethod,
                  })
                }
              >
                <option value="hammer">Hammer</option>
                <option value="sledgehammer">Sledgehammer</option>
                <option value="harvester">Harvester</option>
              </select>
            </label>
            <Toggle
              label="Avoid enemy-held ground and coast"
              checked={settings.safeRoutesOnly}
              onChange={(v) => settingsStore.patch({ safeRoutesOnly: v })}
            />
            <label className="flex items-center gap-2 text-xs text-ink-300">
              Needed within
              <input
                className={`${inputClass} !w-20`}
                type="number"
                min={1}
                placeholder="min"
                aria-label="Deadline in minutes"
                value={deadlineInput}
                onChange={(e) => set({ deadlineInput: e.target.value })}
              />
              minutes (real time)
            </label>
            <Toggle
              label="Stock only: move existing goods, no gathering or production"
              checked={stockOnly}
              onChange={(v) => set({ stockOnly: v })}
            />
            <Toggle
              label="Craft from scratch (ignore my stockpiles)"
              checked={craftFromScratch && !stockOnly}
              onChange={(v) => set({ craftFromScratch: v })}
            />
            <Toggle
              label="Allow Mass Production Factory orders"
              checked={settings.allowMpf}
              onChange={(v) => settingsStore.patch({ allowMpf: v })}
            />
            <Toggle
              label="Allow mines (stock not guaranteed)"
              checked={settings.allowMines}
              onChange={(v) => settingsStore.patch({ allowMines: v })}
            />
          </div>
        </>
      )}

      <div className="text-xs text-ink-400">
        {props.hasStart ? (
          <span>
            Starting from your marked position.{' '}
            <button
              type="button"
              className="underline hover:text-ink-200"
              onClick={props.onClearStart}
            >
              Clear
            </button>
          </span>
        ) : (
          'Right-click the map to set where you start, pin a site or block a road.'
        )}
      </div>

      {props.error && <Notice tone="error">{props.error}</Notice>}
      <SidebarActions>
        {blocker && <div className="text-xs text-ink-400">{blocker}</div>}
        <Button
          variant="primary"
          disabled={blocker !== null || props.busy}
          onClick={() =>
            goal &&
            props.onPlan({
              goal,
              transportName: transport,
              useSea: settings.defaultUseSea,
              shipName: ship,
              useRail: settings.defaultUseRail,
              trainCars: settings.defaultTrainCars,
              selfDeliver: mode === 'vehicle' && draft.selfDeliver,
              craftFromScratch: craftFromScratch && !stockOnly,
              stockOnly,
              deadlineMin,
            })
          }
        >
          {props.busy ? 'Planning…' : 'Plan run'}
        </Button>
      </SidebarActions>
    </div>
  )
}
