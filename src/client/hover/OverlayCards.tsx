// Hover cards for the app's own map markers: pinned sites, route stops, road blocks,
// bridges and the run's start point.

import { PINNED_KIND_LABELS } from '#/shared/pinned-site'
import { formatDistance, formatDuration } from '#/shared/planner/timing'
import { formatAge } from '#/shared/stockpile/lifecycle'
import type { MapBridge } from '../map/map-bridges'
import type { MapRailLink } from '../map/map-rail'
import type { RouteStop } from '../map/overlays'
import type { PinnedSite } from '#/shared/pinned-site'
import type { LogiPlan, PlanLeg, PlanStep } from '#/shared/planner/plan-run'
import type { Reconciled } from '#/shared/stockpile/lifecycle'

function CardTitle(props: { title: string; kicker: string; dot: string }) {
  return (
    <div className="flex items-start gap-2">
      <span
        className={`mt-1.5 size-2.5 shrink-0 rounded-full ring-2 ring-white/80 ${props.dot}`}
      />
      <div className="min-w-0">
        <div className="font-display text-base font-semibold leading-tight tracking-wide text-ink-50">
          {props.title}
        </div>
        <div className="font-display text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-400">
          {props.kicker}
        </div>
      </div>
    </div>
  )
}

export function PinCard(props: {
  site: PinnedSite
  stockpiles: ReadonlyArray<Reconciled>
  now: number
}) {
  const { site } = props
  const newest = Math.max(
    0,
    ...props.stockpiles.map((r) => r.stockpile.importedAt),
  )
  return (
    <>
      <CardTitle
        title={site.name || 'Unnamed site'}
        kicker={`Pinned · ${PINNED_KIND_LABELS[site.kind]}`}
        dot={site.kind === 'facility' ? 'bg-purple-500' : 'bg-amber-500'}
      />
      {site.capabilities.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {site.capabilities.map((c) => (
            <span
              key={c}
              className="rounded-sm border border-ink-600 bg-ink-800 px-1.5 py-px text-[11px] text-ink-200"
            >
              {c.replace('/', ' › ')}
            </span>
          ))}
        </div>
      ) : (
        <div className="text-xs text-ink-500">No capabilities set.</div>
      )}
      <div className="text-xs text-ink-300">
        {props.stockpiles.length === 0
          ? 'No stockpile imported here.'
          : `${props.stockpiles.length} stockpile${
              props.stockpiles.length === 1 ? '' : 's'
            } · newest ${formatAge(newest, props.now)}`}
      </div>
    </>
  )
}

export function StopCard(props: {
  stop: RouteStop
  plan: LogiPlan
  done: ReadonlySet<string>
  /** Display name of the bridge at a point stored on a leg. */
  bridgeName: (point: [number, number]) => string
}) {
  const steps = props.stop.steps.map((i) => ({
    index: i,
    step: props.plan.steps[i],
    leg: props.plan.legs.find((l) => l.toStep === i),
  }))
  const first = steps[0]
  return (
    <>
      <CardTitle
        title={first.step.siteLabel}
        kicker={`Route stop · step ${props.stop.label}`}
        dot={props.stop.done ? 'bg-green-500' : 'bg-cyan-700'}
      />
      {first.leg && (
        <div className="text-xs text-ink-400">
          Drive in: {formatDistance(first.leg.metres)} ·{' '}
          {formatDuration(first.leg.travelSec)}
          {first.leg.approximate ? ' (estimate, no road data)' : ''}
          {first.leg.bridges && first.leg.bridges.length > 0
            ? ` · crossing ${first.leg.bridges.map(props.bridgeName).join(', ')}`
            : ''}
        </div>
      )}
      <ol className="space-y-1.5">
        {steps.map(({ index, step }) => {
          const isDone = props.done.has(step.taskId)
          const timing = [
            `arrive +${formatDuration(step.arriveSec)}`,
            step.workSec > 0 ? `${formatDuration(step.workSec)} work` : '',
            step.waitSec > 0 ? `${formatDuration(step.waitSec)} wait` : '',
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={`${step.taskId}-${step.action}`} className="flex gap-2">
              <span
                className={`mt-px flex size-4 shrink-0 items-center justify-center rounded-sm border text-[10px] ${
                  isDone
                    ? 'border-green-500/60 bg-green-500/20 text-green-300'
                    : 'border-ink-600 text-ink-400'
                }`}
              >
                {isDone ? '✓' : index + 1}
              </span>
              <div
                className={`min-w-0 text-xs ${isDone ? 'text-ink-500 line-through' : ''}`}
              >
                <div className="text-ink-100">{step.title}</div>
                {step.detail && (
                  <div className="text-ink-400">{step.detail}</div>
                )}
                <div className="text-ink-500">
                  {timing}
                  {step.estimate ? ' (estimate)' : ''}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}

export function BlockCard(props: { radiusMetres: number }) {
  return (
    <>
      <CardTitle title="Road blocked" kicker="Your marker" dot="bg-red-500" />
      <div className="text-xs text-ink-300">
        Planned routes avoid roads within about {props.radiusMetres} m of this
        point.
      </div>
    </>
  )
}

export function BridgeCard(props: { bridge: MapBridge }) {
  const { bridge } = props
  return (
    <>
      <CardTitle
        title={bridge.name}
        kicker={bridge.destroyed ? 'Bridge · marked destroyed' : 'Bridge'}
        dot={bridge.destroyed ? 'bg-red-500' : 'bg-sky-400'}
      />
      <div className="text-xs text-ink-300">
        {formatDistance(bridge.bridge.metres)} long
        {bridge.place ? ` · ${bridge.place}` : ''}
      </div>
      <div className="text-xs text-ink-400">
        {bridge.destroyed
          ? 'Planned routes go around it; the road beside it stays open.'
          : 'Planned routes may cross it.'}
      </div>
    </>
  )
}

export function RailCard(props: { link: MapRailLink; trainSpeed: number }) {
  const { link } = props
  const kicker =
    link.state === 'broken'
      ? 'Rail link · broken'
      : link.state === 'straight'
        ? 'Rail link · straight, estimate'
        : 'Rail link · drawn track'
  return (
    <>
      <CardTitle
        title={`${link.fromLabel} → ${link.toLabel}`}
        kicker={kicker}
        dot={
          link.state === 'broken'
            ? 'bg-red-500'
            : link.state === 'straight'
              ? 'bg-orange-300'
              : 'bg-stone-700'
        }
      />
      <div className="text-xs text-ink-300">
        {formatDistance(link.metres)}
        {link.state !== 'broken' &&
          ` · about ${formatDuration(link.metres / props.trainSpeed)} by train`}
      </div>
      <div className="text-xs text-ink-400">
        {link.state === 'broken'
          ? link.status.ok
            ? ''
            : link.status.reason === 'station-missing'
              ? 'A station it joins is no longer a pinned rail station. Trains cannot use it until it is fixed.'
              : 'Its junction no longer lies on usable track. Trains cannot use it until it is redrawn.'
          : link.state === 'straight'
            ? 'Timed as a straight line plus 30%. Draw the track for an exact time.'
            : 'Timed along the drawn track.'}
      </div>
    </>
  )
}

/** A leg of the open run, under the cursor where it can be dragged onto other roads. */
export function LegCard(props: { leg: PlanLeg; plan: LogiPlan }) {
  const { leg } = props
  const to = props.plan.steps[leg.toStep] as PlanStep | undefined
  const vias = leg.vias?.length ?? 0
  return (
    <>
      <CardTitle
        title={`Drive to ${to?.siteLabel ?? 'the next stop'}`}
        kicker={`${formatDistance(leg.metres)} · ${formatDuration(leg.travelSec)}`}
        dot="bg-sky-400"
      />
      <div className="text-xs text-ink-300">
        {vias > 0
          ? `Goes through ${vias} point${vias === 1 ? '' : 's'} you chose.`
          : 'The quickest roads.'}
      </div>
    </>
  )
}

export function ViaCard() {
  return (
    <>
      <CardTitle
        title="Route point"
        kicker="Your choice of road"
        dot="bg-white"
      />
      <div className="text-xs text-ink-300">
        This leg is planned through this point.
      </div>
    </>
  )
}

export function StartCard(props: { inRun: boolean }) {
  return (
    <>
      <CardTitle
        title="Run start"
        kicker={props.inRun ? 'Used by the open run' : 'Next run starts here'}
        dot="bg-pink-400"
      />
      <div className="text-xs text-ink-300">
        Planned routes begin from this point.
      </div>
    </>
  )
}
