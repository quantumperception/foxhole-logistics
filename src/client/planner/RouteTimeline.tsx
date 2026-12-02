// The run's active time as one bar: driving, sailing, rail, loading, work and timer waits,
// in step order. Hovering a piece highlights its leg or stop on the map.

import { useState } from 'react'
import { formatDistance, formatDuration } from '#/shared/planner/timing'
import type { PlanResponse } from '#/shared/planner/plan-entry'

type Kind = 'drive' | 'sail' | 'port' | 'rail' | 'station' | 'work' | 'wait'

interface Piece {
  kind: Kind
  sec: number
  step: number
  text: string
}

const STYLE: Record<Kind, { label: string; className: string }> = {
  drive: { label: 'Drive', className: 'bg-sky-400' },
  sail: { label: 'Sail', className: 'bg-teal-400' },
  port: { label: 'Port loading', className: 'bg-teal-900 timeline-hatch' },
  rail: { label: 'Train', className: 'bg-orange-400' },
  station: {
    label: 'Station loading',
    className: 'bg-orange-900 timeline-hatch',
  },
  work: { label: 'Work', className: 'bg-amber-400' },
  wait: { label: 'Timer', className: 'bg-violet-400' },
}

function pieces(plan: PlanResponse): {
  list: Array<Piece>
  breaks: Array<{ atSec: number; waitSec: number; step: number }>
} {
  const list: Array<Piece> = []
  const breaks: Array<{ atSec: number; waitSec: number; step: number }> = []
  const legByStep = new Map(plan.legs.map((l) => [l.toStep, l]))
  let clock = 0
  const push = (p: Piece) => {
    if (p.sec <= 0.5) return
    list.push(p)
    clock += p.sec
  }
  plan.steps.forEach((step, i) => {
    const leg = legByStep.get(i)
    const to = `to ${i + 1}. ${step.siteLabel}`
    if (leg?.own) {
      // The delivered vehicle moves itself: one piece, sailed or driven.
      const sail = leg.own.mode === 'sail'
      push({
        kind: sail ? 'sail' : 'drive',
        sec: leg.travelSec,
        step: i,
        text: `${leg.own.vehicle} ${sail ? 'sails' : 'drives'} itself ${to} · ${formatDistance(leg.metres)}`,
      })
    } else if (leg?.rail && (leg.railSec ?? 0) > 0) {
      const rail = leg.rail
      const railSec = leg.railSec ?? 0
      const drive = Math.max(0, leg.travelSec - railSec)
      const land = (leg.segments ?? []).filter((s) => s.mode === 'land')
      const before = land.at(0)?.metres ?? 0
      const after = land.at(-1)?.metres ?? 0
      const share = before + after > 0 ? before / (before + after) : 0.5
      const station = rail.stationSec
      push({
        kind: 'drive',
        sec: drive * share,
        step: i,
        text: `Drive to ${rail.fromStation}`,
      })
      push({
        kind: 'station',
        sec: station / 2,
        step: i,
        text: `Load the train at ${rail.fromStation}`,
      })
      push({
        kind: 'rail',
        sec: railSec - station,
        step: i,
        text: `Train ${rail.fromStation} → ${rail.toStation}${
          rail.loads > 1 ? ` · ${rail.loads} train loads` : ''
        }${rail.approximate ? ' (estimate)' : ''}`,
      })
      push({
        kind: 'station',
        sec: station / 2,
        step: i,
        text: `Unload at ${rail.toStation}`,
      })
      push({
        kind: 'drive',
        sec: drive * (1 - share),
        step: i,
        text: `Drive ${to}`,
      })
    } else if (leg) {
      const sail = leg.sailSec ?? 0
      const drive = Math.max(0, leg.travelSec - sail)
      const sea = leg.sea
      if (!sea || sail === 0) {
        push({
          kind: 'drive',
          sec: drive,
          step: i,
          text: `Drive ${to} · ${formatDistance(leg.metres)}`,
        })
      } else {
        // Split the driving by the length of the road before and after the ship.
        const land = (leg.segments ?? []).filter((s) => s.mode === 'land')
        const before = land.at(0)?.metres ?? 0
        const after = land.at(-1)?.metres ?? 0
        const share = before + after > 0 ? before / (before + after) : 0.5
        const port = sea.portSec ?? 0
        push({
          kind: 'drive',
          sec: drive * share,
          step: i,
          text: `Drive to ${sea.fromPort}`,
        })
        push({
          kind: 'port',
          sec: port / 2,
          step: i,
          text: `Load ${sea.ship} at ${sea.fromPort}`,
        })
        push({
          kind: 'sail',
          sec: sail - port,
          step: i,
          text: `Sail ${sea.ship} ${sea.fromPort} → ${sea.toPort}${
            sea.loads > 1 ? ` · ${sea.loads} ship loads` : ''
          }`,
        })
        push({
          kind: 'port',
          sec: port / 2,
          step: i,
          text: `Unload at ${sea.toPort}`,
        })
        push({
          kind: 'drive',
          sec: drive * (1 - share),
          step: i,
          text: `Drive ${to}`,
        })
      }
    }
    push({
      kind: 'work',
      sec: step.workSec,
      step: i,
      text: `${i + 1}. ${step.title}`,
    })
    if (step.phaseBreak) {
      breaks.push({ atSec: clock, waitSec: step.waitSec, step: i })
    } else {
      push({
        kind: 'wait',
        sec: step.waitSec,
        step: i,
        text: `${i + 1}. Wait for ${step.item}`,
      })
    }
  })
  return { list, breaks }
}

export function RouteTimeline(props: {
  plan: PlanResponse
  onHighlight: (step: number | null) => void
}) {
  const [hover, setHover] = useState<Piece | null>(null)
  const { list, breaks } = pieces(props.plan)
  const total = list.reduce((t, p) => t + p.sec, 0)
  if (total <= 0) return null
  const used = new Set(list.map((p) => p.kind))
  return (
    <div className="space-y-1.5" aria-label="Run timeline">
      <div className="relative pt-4">
        {breaks.map((b) => (
          <div
            key={b.step}
            className="absolute top-0 -translate-x-1/2 text-[10px] whitespace-nowrap text-violet-200"
            style={{ left: `${(b.atSec / total) * 100}%` }}
            title={`Phase break after step ${b.step + 1}: come back in ${formatDuration(b.waitSec)}`}
          >
            ⏸ {formatDuration(b.waitSec)}
          </div>
        ))}
        <div className="relative flex h-5 overflow-hidden rounded-sm border border-ink-700 bg-ink-950">
          {list.map((p, k) => (
            <div
              key={k}
              className={`h-full border-r border-ink-950/60 last:border-r-0 ${STYLE[p.kind].className} ${
                hover === p ? 'brightness-125' : 'opacity-90'
              }`}
              style={{ flexGrow: p.sec, flexBasis: 0, minWidth: 1 }}
              onMouseEnter={() => {
                setHover(p)
                props.onHighlight(p.step)
              }}
              onMouseLeave={() => {
                setHover(null)
                props.onHighlight(null)
              }}
              title={`${p.text} · ${formatDuration(p.sec)}`}
            />
          ))}
          {breaks.map((b) => (
            <div
              key={b.step}
              className="absolute inset-y-0 w-0.5 bg-violet-200"
              style={{ left: `${(b.atSec / total) * 100}%` }}
            />
          ))}
        </div>
      </div>
      <div className="min-h-4 text-[11px] text-ink-300">
        {hover ? (
          <>
            <span className="text-ink-100">{hover.text}</span> ·{' '}
            {formatDuration(hover.sec)}
          </>
        ) : (
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-ink-400">
            {(Object.keys(STYLE) as Array<Kind>)
              .filter((k) => used.has(k))
              .map((k) => (
                <span key={k} className="flex items-center gap-1">
                  <span
                    className={`inline-block h-2 w-3 rounded-[1px] ${STYLE[k].className}`}
                  />
                  {STYLE[k].label}
                </span>
              ))}
          </span>
        )}
      </div>
    </div>
  )
}
