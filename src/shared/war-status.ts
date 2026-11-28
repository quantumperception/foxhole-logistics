// War status derived from the snapshot: victory towns held per side, per region and in
// total, and how far into the war we are.

import { FLAG_VICTORY_BASE } from './flags'
import type { RegionSnapshot, Structure } from './snapshot-types'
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
  lastUpdated: number
  stale: boolean
}

export function regionStatus(region: RegionSnapshot): RegionStatus {
  return {
    victoryTowns: victoryTowns(region.structures),
    scorchedVictoryTowns: region.scorchedVictoryTowns,
    lastUpdated: region.lastUpdated,
    stale: region.stale,
  }
}

/** 1-based day of the war, or null before the war has started. */
export function warDay(
  conquestStartTime: number | null,
  now: number,
): number | null {
  if (conquestStartTime === null || now < conquestStartTime) return null
  return Math.floor((now - conquestStartTime) / 86_400_000) + 1
}
