// Shared content for the hover card and the Selected panel.

import { MapIcon } from '../map/MapIcon'
import { Tag } from '../ui'
import { decodeFlags } from '#/shared/flags'
import { gridRef } from '#/shared/hex-layout'
import { TEAM_LABELS } from '#/shared/map-model'
import { formatAge } from '#/shared/stockpile/lifecycle'
import { townServices } from '#/shared/town-assignment'
import { regionStatus } from '#/shared/war-status'
import type { MapStructure } from '#/shared/map-model'
import type { RegionSnapshot } from '#/shared/snapshot-types'
import type { TeamId } from '#/shared/warapi-types'

export const TEAM_TEXT: Record<TeamId, string> = {
  WARDENS: 'text-warden-text',
  COLONIALS: 'text-colonial-text',
  NONE: 'text-ink-300',
}

export const TEAM_BG: Record<TeamId, string> = {
  WARDENS: 'bg-warden',
  COLONIALS: 'bg-colonial',
  NONE: 'bg-ink-500',
}

/** Services shown on a hover card before folding into "+N more". */
const HOVER_SERVICES = 6

function flagTags(flags: number) {
  const f = decodeFlags(flags)
  const out: Array<{ label: string; title: string; tone: 'amber' | 'red' }> = []
  if (f.victory)
    out.push({
      label: 'Victory town',
      title: 'Counts toward the victory towns a side needs to win the war.',
      tone: 'amber',
    })
  if (f.scorched)
    out.push({
      label: 'Scorched',
      title: 'Hit by a rocket strike and left scorched.',
      tone: 'red',
    })
  if (f.buildSite)
    out.push({
      label: 'Build site',
      title: 'Under construction.',
      tone: 'amber',
    })
  if (f.townClaimed)
    out.push({
      label: 'Claimed',
      title: 'The town has been claimed by the side that holds it.',
      tone: 'amber',
    })
  return out
}

export function TeamDots(props: { counts: Record<TeamId, number> }) {
  const entries = (['WARDENS', 'COLONIALS', 'NONE'] as const).filter(
    (t) => props.counts[t] > 0,
  )
  if (entries.length === 0) return <span className="text-ink-500">none</span>
  return (
    <span className="inline-flex items-center gap-2">
      {entries.map((t) => (
        <span
          key={t}
          className="inline-flex items-center gap-1"
          title={TEAM_LABELS[t]}
        >
          <span className={`size-2 rounded-full ${TEAM_BG[t]}`} />
          <span className="tabular-nums text-ink-200">
            {props.counts[t].toLocaleString('en-US')}
          </span>
        </span>
      ))}
    </span>
  )
}

export function StructureInfo(props: {
  structure: MapStructure
  /** Structures of the same region, to list the town's services. */
  regionStructures: ReadonlyArray<MapStructure>
  /** The region's snapshot, for its war status and freshness. */
  region?: RegionSnapshot
  now: number
  variant: 'hover' | 'panel'
}) {
  const s = props.structure
  const flags = flagTags(s.flags)
  const services = townServices(props.regionStructures, s.town)
  const shownServices =
    props.variant === 'hover' ? services.slice(0, HOVER_SERVICES) : services
  const place =
    s.locality && s.locality !== s.town && s.town
      ? `${s.locality}, near ${s.town}`
      : (s.locality ?? s.town)
  const status = props.region ? regionStatus(props.region) : null

  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex gap-2.5">
        <div className={`w-0.5 shrink-0 rounded-full ${TEAM_BG[s.team]}`} />
        <MapIcon
          iconType={s.iconType}
          team={s.team}
          size={32}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <div className="font-display text-base font-semibold leading-tight tracking-wide text-ink-50">
            {s.def.name}
          </div>
          <div
            className={`font-display text-xs font-semibold uppercase tracking-wider ${TEAM_TEXT[s.team]}`}
          >
            {TEAM_LABELS[s.team]}
          </div>
        </div>
      </div>

      <div className="text-xs leading-snug text-ink-300">
        {place && <div className="text-ink-200">{place}</div>}
        <div>
          {s.regionDisplayName}
          <span className="text-ink-500"> · </span>
          <span className="font-mono text-[11px] text-ink-400">
            {gridRef(s.x, s.y)}
          </span>
        </div>
      </div>

      {flags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {flags.map((f) => (
            <Tag key={f.label} title={f.title} tone={f.tone}>
              {f.label}
            </Tag>
          ))}
        </div>
      )}

      {services.length > 0 && (
        <div className="space-y-1">
          <div className="font-display text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-500">
            In {s.town}
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
            {shownServices.map((v) => (
              <div
                key={v.label}
                className="flex min-w-0 items-center gap-1.5 text-xs text-ink-200"
              >
                <MapIcon iconType={v.iconType} team={s.team} size={16} />
                <span className="truncate">{v.label}</span>
                {v.count > 1 && (
                  <span className="shrink-0 tabular-nums text-ink-500">
                    ×{v.count}
                  </span>
                )}
              </div>
            ))}
          </div>
          {shownServices.length < services.length && (
            <div className="text-xs text-ink-500">
              +{services.length - shownServices.length} more
            </div>
          )}
        </div>
      )}

      {status && (
        <div className="space-y-0.5 border-t border-ink-700/80 pt-2 text-xs text-ink-400">
          <div className="flex items-center justify-between gap-2">
            <span>Victory towns in {s.regionDisplayName}</span>
            <TeamDots counts={status.victoryTowns} />
          </div>
          {status.scorchedVictoryTowns > 0 && (
            <div className="flex justify-between gap-2">
              <span>Scorched victory towns</span>
              <span className="tabular-nums text-red-300">
                {status.scorchedVictoryTowns}
              </span>
            </div>
          )}
          {status.report && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span>Casualties this war</span>
                <TeamDots
                  counts={{
                    WARDENS: status.report.wardenCasualties,
                    COLONIALS: status.report.colonialCasualties,
                    NONE: 0,
                  }}
                />
              </div>
              <div className="flex justify-between gap-2">
                <span>Enlistments</span>
                <span className="tabular-nums text-ink-200">
                  {status.report.totalEnlistments.toLocaleString('en-US')}
                </span>
              </div>
            </>
          )}
          <div className={status.stale ? 'text-orange-300' : 'text-ink-500'}>
            {status.stale
              ? `Stale: the last refresh failed. Data from ${formatAge(status.lastUpdated, props.now)}.`
              : `Region updated ${formatAge(status.lastUpdated, props.now)}`}
          </div>
        </div>
      )}
    </div>
  )
}
