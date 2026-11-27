// Flattens a snapshot into the list the map draws and the planner searches: every
// structure with its region, world position and catalog entry resolved.

import { toWorld } from './hex-layout'
import { iconDef } from './icon-catalog'
import { regionDef } from './regions'
import type { IconDef, StructureCategory } from './icon-catalog'
import type { Snapshot, Structure } from './snapshot-types'
import type { TeamId } from './warapi-types'

export interface MapStructure extends Structure {
  region: string
  regionDisplayName: string
  regionStale: boolean
  /** World coordinates (region-image pixels, y down). */
  wx: number
  wy: number
  def: IconDef
}

export function flattenSnapshot(snapshot: Snapshot): Array<MapStructure> {
  const out: Array<MapStructure> = []
  for (const region of snapshot.regions) {
    const def = regionDef(region.name)
    if (!def) continue
    for (const s of region.structures) {
      const w = toWorld(def, s.x, s.y)
      out.push({
        ...s,
        region: region.name,
        regionDisplayName: def.displayName,
        regionStale: region.stale,
        wx: w.x,
        wy: w.y,
        def: iconDef(s.iconType),
      })
    }
  }
  return out
}

export interface MapFilter {
  teams: ReadonlySet<TeamId>
  categories: ReadonlySet<StructureCategory>
}

export function applyFilter(
  structures: ReadonlyArray<MapStructure>,
  filter: MapFilter,
): Array<MapStructure> {
  return structures.filter(
    (s) => filter.teams.has(s.team) && filter.categories.has(s.def.category),
  )
}

export const TEAM_LABELS: Record<TeamId, string> = {
  NONE: 'Neutral',
  WARDENS: 'Wardens',
  COLONIALS: 'Colonials',
}
