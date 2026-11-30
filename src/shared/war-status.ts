// War status derived from the snapshot: victory towns held per side, per region and in
// total, and how far into the war we are.

import { FLAG_VICTORY_BASE } from './flags'
import type {
  RegionReport,
  RegionSnapshot,
  Structure,
  WarSummary,
} from './snapshot-types'
import type { TeamId } from './warapi-types'

export type TeamCounts = Record<TeamId, number>

/** Victory towns (structures flagged as victory bases) held by each side. */
export function victoryTowns(structures: Iterable<Structure>): TeamCounts {
  const out: TeamCounts = { WARDENS: 0, COLONIALS: 0, NONE: 0 }
  for (const s of structures) {
    if ((s.flags & FLAG_VICTORY_BASE) !== 0) out[s.team]++
  }
  return out
}

export interface RegionStatus {
  victoryTowns: TeamCounts
  scorchedVictoryTowns: number
  report: RegionReport | null
  lastUpdated: number
  stale: boolean
}

export function regionStatus(region: RegionSnapshot): RegionStatus {
  return {
    victoryTowns: victoryTowns(region.structures),
    scorchedVictoryTowns: region.scorchedVictoryTowns,
    report: region.report,
    lastUpdated: region.lastUpdated,
    stale: region.stale,
  }
}

export interface VictoryTarget {
  /** Victory towns a side needs right now to win outright. */
  required: number
  /** Scorched victory towns already subtracted from the configured number. */
  scorched: number
}

/**
 * The War API's `requiredVictoryTowns` is static config; each scorched victory town
 * lowers the real target by one.
 */
export function victoryTarget(
  war: Pick<WarSummary, 'requiredVictoryTowns'>,
  regions: Iterable<Pick<RegionSnapshot, 'scorchedVictoryTowns'>>,
): VictoryTarget {
  let scorched = 0
  for (const r of regions) scorched += r.scorchedVictoryTowns
  return {
    required: Math.max(0, war.requiredVictoryTowns - scorched),
    scorched,
  }
}

export interface WarTotals {
  enlistments: number
  casualties: Record<Exclude<TeamId, 'NONE'>, number>
  /** Regions whose report has loaded; the sums cover only these. */
  regionsReported: number
}

/** War-wide sums of the regions' war reports, or null when none has loaded. */
export function warTotals(
  regions: Iterable<Pick<RegionSnapshot, 'report'>>,
): WarTotals | null {
  const out: WarTotals = {
    enlistments: 0,
    casualties: { WARDENS: 0, COLONIALS: 0 },
    regionsReported: 0,
  }
  for (const { report } of regions) {
    if (!report) continue
    out.enlistments += report.totalEnlistments
    out.casualties.WARDENS += report.wardenCasualties
    out.casualties.COLONIALS += report.colonialCasualties
    out.regionsReported++
  }
  return out.regionsReported > 0 ? out : null
}

/** Time left until `until`, e.g. "3 d 4 h", "5 h 20 min", "12 min". */
export function formatRemaining(until: number, now: number): string {
  const minutes = Math.max(0, Math.ceil((until - now) / 60_000))
  if (minutes === 0) return 'now'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`
  const mins = minutes % 60
  if (hours > 0) return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`
  return `${mins} min`
}

/** 1-based day of the war, or null before the war has started. */
export function warDay(
  conquestStartTime: number | null,
  now: number,
): number | null {
  if (conquestStartTime === null || now < conquestStartTime) return null
  return Math.floor((now - conquestStartTime) / 86_400_000) + 1
}
