// Route options: the same run with another truck, another ship or without ships, ranked
// against the plan being shown, and the recommendation to switch when one is clearly better.

import { Lightbulb, Ship, TrainFront, Truck } from 'lucide-react'
import { Button, SectionTitle, Tag } from '../ui'
import { formatDuration } from '#/shared/planner/timing'
import type { PlanResponse } from '#/shared/planner/plan-entry'
import type { RouteChoice, RouteOption } from '#/shared/planner/route-options'

function delta(option: RouteOption, current: RouteOption | undefined): string {
  if (!option.ok) return 'no route'
  // An incomplete plan is quicker only because it leaves work out.
  if (!option.complete && current?.complete) return 'incomplete'
  if (!current?.ok) return formatDuration(option.activeSec)
  const d = option.activeSec - current.activeSec
  if (Math.abs(d) < 30) return 'same'
  return `${d < 0 ? '−' : '+'}${formatDuration(Math.abs(d))}`
}

const choiceOf = (o: RouteOption): RouteChoice => ({
  transportName: o.transportName,
  shipName: o.shipName,
  rail: o.rail === true,
})

export function RecommendationBanner(props: {
  plan: PlanResponse
  busy: boolean
  onUse: (choice: RouteChoice) => void
}) {
  const rec = props.plan.recommendation
  const option = props.plan.options?.find((o) => o.id === rec?.optionId)
  if (!rec || !option) return null
  return (
    <div className="flex items-start gap-2 rounded-sm border border-khaki-500/50 bg-khaki-500/10 px-2 py-1.5 text-xs text-khaki-100">
      <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-khaki-300" />
      <div className="min-w-0 flex-1">
        {rec.reason}
        {rec.savesSec >= 60 && <> Saves {formatDuration(rec.savesSec)}.</>}
      </div>
      <Button
        variant="primary"
        disabled={props.busy}
        onClick={() => props.onUse(choiceOf(option))}
      >
        Use this
      </Button>
    </div>
  )
}

export function RouteOptions(props: {
  plan: PlanResponse
  busy: boolean
  onUse: (choice: RouteChoice) => void
  onCompare: () => void
}) {
  const { plan } = props
  const options = plan.options ?? []
  const current = options.find((o) => o.current)
  const slowest = Math.max(
    1,
    ...options.filter((o) => o.ok).map((o) => o.activeSec),
  )
  const sails = options.some((o) => o.shipName !== null)

  if (plan.comparison === 'deferred') {
    return (
      <div className="space-y-1.5">
        <SectionTitle>Route options</SectionTitle>
        <div className="flex items-center justify-between gap-2 text-xs text-ink-400">
          This run is large, so other trucks and ships were not compared.
          <Button disabled={props.busy} onClick={props.onCompare}>
            Compare
          </Button>
        </div>
      </div>
    )
  }
  if (options.length <= 1 && !plan.unsafeInfo) return null

  return (
    <div className="space-y-1.5">
      <SectionTitle>Route options</SectionTitle>
      <ul className="space-y-1">
        {options.map((o) => {
          const recommended = plan.recommendation?.optionId === o.id
          return (
            <li
              key={o.id}
              className={`rounded-sm border px-2 py-1.5 text-xs ${
                o.current
                  ? 'border-sky-500/50 bg-sky-950/30'
                  : recommended
                    ? 'border-khaki-500/60 bg-khaki-500/10'
                    : 'border-ink-800 bg-ink-950/60'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <Truck className="size-3.5 shrink-0 text-sky-300" />
                {o.shipName && (
                  <Ship className="size-3.5 shrink-0 text-teal-300" />
                )}
                {o.rail && o.railSec > 0 && (
                  <TrainFront className="size-3.5 shrink-0 text-orange-300" />
                )}
                <span
                  className="min-w-0 flex-1 truncate text-ink-100"
                  title={o.label}
                >
                  {o.label}
                </span>
                <span
                  className={`tabular-nums ${
                    o.current
                      ? 'text-ink-200'
                      : delta(o, current).startsWith('−')
                        ? 'text-emerald-300'
                        : 'text-ink-400'
                  }`}
                >
                  {o.current ? formatDuration(o.activeSec) : delta(o, current)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-800">
                  {o.ok && (
                    <div
                      className={`h-full rounded-full ${
                        o.shipName && o.sailSec > 0
                          ? 'bg-gradient-to-r from-sky-400 to-teal-400'
                          : 'bg-sky-400'
                      } ${o.complete ? '' : 'opacity-40'}`}
                      style={{ width: `${(o.activeSec / slowest) * 100}%` }}
                    />
                  )}
                </div>
                {!o.current && o.ok && (
                  <button
                    type="button"
                    disabled={props.busy}
                    onClick={() => props.onUse(choiceOf(o))}
                    className="text-[11px] font-semibold text-khaki-300 hover:text-khaki-100 disabled:text-ink-500"
                  >
                    Use this
                  </button>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-1 empty:hidden">
                {o.current && <Tag tone="ink">Current</Tag>}
                {recommended && <Tag>Recommended</Tag>}
                {o.ok && !o.complete && (
                  <Tag
                    tone="red"
                    title="Some steps cannot be placed on this route."
                  >
                    Incomplete
                  </Tag>
                )}
                {o.enemyCoast && (
                  <Tag title="A sea leg passes close to enemy-held coast.">
                    Enemy coast
                  </Tag>
                )}
                {o.enemyGround && (
                  <Tag title="A rail leg runs over enemy-held ground.">
                    Enemy ground
                  </Tag>
                )}
                {o.railEstimate && o.railSec > 0 && (
                  <Tag
                    tone="ink"
                    title="A rail leg uses a straight rail link, so its time is an estimate."
                  >
                    Rail estimate
                  </Tag>
                )}
                {o.meetsDeadline === false && (
                  <Tag tone="red">Misses deadline</Tag>
                )}
                {o.loads > 1 && <Tag tone="ink">{o.loads} loads</Tag>}
              </div>
            </li>
          )
        })}
      </ul>
      {plan.unsafeInfo && (
        <div className="rounded-sm border border-dashed border-ink-600 px-2 py-1.5 text-xs text-ink-300">
          With enemy ground and coast allowed:{' '}
          <span className="text-ink-100">
            {formatDuration(plan.unsafeInfo.activeSec)}
          </span>
          {plan.unsafeInfo.complete ? '' : ', still incomplete'}. Turn off
          “Avoid enemy-held ground and coast” to plan that way.
        </div>
      )}
      {sails && (
        <div className="text-[11px] text-ink-500">
          Sea options assume a ship is already waiting at the first port.
        </div>
      )}
    </div>
  )
}
