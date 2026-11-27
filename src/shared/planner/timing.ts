// Time model for run planning. Values marked ESTIMATE are not from a data source: they are
// starting points the user can tune in settings, and plans label them as estimates.

export type GatherMethod = 'hammer' | 'sledgehammer' | 'harvester'

/** ESTIMATE: raw resource units gathered per second, by method. */
export const GATHER_RATE: Record<GatherMethod, number> = {
  hammer: 1,
  sledgehammer: 2,
  harvester: 6,
}

/** ESTIMATE: time to hammer out one vehicle at a Garage or Shipyard. */
export const HAMMER_BUILD_SEC = 60

/** Timers longer than this split a run into phases (order now, come back later). */
export const PHASE_SPLIT_SEC = 30 * 60

/** ESTIMATE: raw resource units that fit in one inventory slot. */
export const RAW_UNITS_PER_SLOT = 100

/** ESTIMATE: time spent at a stop to load or unload, per stop. */
export const HANDLING_SEC = 30

export function gatherSeconds(units: number, method: GatherMethod): number {
  return units / GATHER_RATE[method]
}

export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h} h ${m.toString().padStart(2, '0')} min`
  if (m > 0) return s >= 30 && m < 10 ? `${m} min ${s} s` : `${m} min`
  return `${s} s`
}

export function formatDistance(metres: number): string {
  return metres >= 1000
    ? `${(metres / 1000).toFixed(1)} km`
    : `${Math.round(metres)} m`
}
