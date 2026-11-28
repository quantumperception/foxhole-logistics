// The war at a glance: war number, day, data age, and each side's victory towns against
// the number needed to win.

import { TEAM_LABELS } from '#/shared/map-model'
import { formatAge } from '#/shared/stockpile/lifecycle'
import { warDay } from '#/shared/war-status'
import type { WarSummary } from '#/shared/snapshot-types'
import type { TeamCounts } from '#/shared/war-status'

export function WarStatus(props: {
  war: WarSummary
  victoryTowns: TeamCounts
  generatedAt: number
  now: number
}) {
  const { war, victoryTowns: vt } = props
  const day = warDay(war.conquestStartTime, props.now)
  const need = Math.max(1, war.requiredVictoryTowns)
  const pct = (n: number) => `${Math.min(100, (n / need) * 100)}%`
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
        <div
          className="space-y-1"
          title={`Victory towns held. A side needs ${war.requiredVictoryTowns} to win.`}
        >
          <div className="flex justify-between font-display text-xs font-semibold uppercase tracking-wider">
            <span className="text-warden-text">
              Wardens <span className="tabular-nums">{vt.WARDENS}</span>
            </span>
            <span className="text-ink-500 normal-case tracking-normal font-sans font-normal">
              {war.requiredVictoryTowns} to win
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
    </div>
  )
}
