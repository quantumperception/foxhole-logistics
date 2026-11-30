// The war at a glance: war number, day, data age, each side's victory towns against the
// number needed to win, the short-conquest deadline, and war-wide casualties.

import { TEAM_LABELS } from '#/shared/map-model'
import { formatAge } from '#/shared/stockpile/lifecycle'
import {
  formatRemaining,
  victoryTarget,
  warDay,
  warTotals,
} from '#/shared/war-status'
import type { RegionSnapshot, WarSummary } from '#/shared/snapshot-types'
import type { TeamCounts } from '#/shared/war-status'

const count = (n: number) => n.toLocaleString('en-US')

function phaseLine(war: WarSummary, now: number): string | null {
  if (war.resistanceStartTime !== null) {
    return `Resistance phase since ${formatAge(war.resistanceStartTime, now)}`
  }
  if (war.conquestEndTime !== null) {
    return `Conquest ended ${formatAge(war.conquestEndTime, now)}`
  }
  return null
}

export function WarStatus(props: {
  war: WarSummary
  regions: ReadonlyArray<RegionSnapshot>
  victoryTowns: TeamCounts
  generatedAt: number
  now: number
}) {
  const { war, victoryTowns: vt } = props
  const day = warDay(war.conquestStartTime, props.now)
  const target = victoryTarget(war, props.regions)
  const totals = warTotals(props.regions)
  const phase = phaseLine(war, props.now)
  const deadline = war.scheduledConquestEndTime
  const need = Math.max(1, target.required)
  const pct = (n: number) => `${Math.min(100, (n / need) * 100)}%`
  const targetTitle =
    target.scorched > 0
      ? `Victory towns held. A side needs ${target.required} to win: ${war.requiredVictoryTowns} less ${target.scorched} scorched.`
      : `Victory towns held. A side needs ${target.required} to win.`
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs text-ink-400">
        <span>
          <span className="font-display font-semibold uppercase tracking-wider text-ink-200">
            War {war.warNumber}
          </span>
          {day !== null && <> · Day {day}</>}
        </span>
        <span title="When this map data was fetched">
          updated {formatAge(props.generatedAt, props.now)}
        </span>
      </div>
      {war.winner !== 'NONE' ? (
        <div className="font-display text-sm font-semibold uppercase tracking-wider text-khaki-300">
          {TEAM_LABELS[war.winner]} won this war
        </div>
      ) : (
        <div className="space-y-1" title={targetTitle}>
          <div className="flex justify-between font-display text-xs font-semibold uppercase tracking-wider">
            <span className="text-warden-text">
              Wardens <span className="tabular-nums">{vt.WARDENS}</span>
            </span>
            <span className="text-ink-500 normal-case tracking-normal font-sans font-normal">
              {target.required} to win
            </span>
            <span className="text-colonial-text">
              <span className="tabular-nums">{vt.COLONIALS}</span> Colonials
            </span>
          </div>
          <div className="flex h-1.5 gap-px overflow-hidden rounded-sm bg-ink-950">
            <div className="flex flex-1 justify-end bg-ink-800">
              <div className="bg-warden" style={{ width: pct(vt.WARDENS) }} />
            </div>
            <div className="flex flex-1 bg-ink-800">
              <div
                className="bg-colonial"
                style={{ width: pct(vt.COLONIALS) }}
              />
            </div>
          </div>
        </div>
      )}
      {war.winner === 'NONE' && deadline !== null && (
        <div
          className="text-[11px] text-amber-300"
          title="A short conquest ends at a scheduled time instead of running until one side holds enough victory towns."
        >
          Short conquest · ends{' '}
          {deadline > props.now
            ? `in ${formatRemaining(deadline, props.now)}`
            : 'now'}
          {war.shortRequiredVictoryTowns > 0 && (
            <> · {war.shortRequiredVictoryTowns} towns win at the deadline</>
          )}
        </div>
      )}
      {phase && <div className="text-[11px] text-ink-400">{phase}</div>}
      {totals && (
        <div
          className="flex justify-between gap-2 text-[11px] text-ink-400"
          title={`Casualties and enlistments this war, summed over the war reports of ${totals.regionsReported} regions.`}
        >
          <span>
            <span className="tabular-nums text-ink-200">
              {count(totals.casualties.WARDENS)}
            </span>{' '}
            lost
          </span>
          <span>
            <span className="tabular-nums text-ink-200">
              {count(totals.enlistments)}
            </span>{' '}
            enlisted
          </span>
          <span>
            <span className="tabular-nums text-ink-200">
              {count(totals.casualties.COLONIALS)}
            </span>{' '}
            lost
          </span>
        </div>
      )}
    </div>
  )
}
