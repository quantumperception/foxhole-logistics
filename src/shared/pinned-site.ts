// Pinned sites: places the user marks because the War API does not show them
// (player-built facilities and bunker bases).

import { isWorldSource, rawResource } from './planner/site-kinds'
import type { RecipeData } from './planner/recipe-types'

export type PinnedSiteKind = 'facility' | 'bunker-base' | 'other'

export interface PinnedSite {
  id: string
  shard: string
  warId: string
  kind: PinnedSiteKind
  name: string
  /** World coordinates. */
  wx: number
  wy: number
  /** What the site can do, e.g. "Small Assembly Station/Tank Factory". */
  capabilities: Array<string>
  createdAt: number
}

export const PINNED_KIND_LABELS: Record<PinnedSiteKind, string> = {
  facility: 'Facility',
  'bunker-base': 'Bunker base',
  other: 'Other',
}

export interface CapabilityGroup {
  /** Building, e.g. "Metalworks Factory". */
  source: string
  /** Upgrades with their own recipes, e.g. "Blast Furnace". */
  upgrades: Array<string>
}

/** Facility buildings and upgrades that appear in the recipe data, for the pin dialog. */
export function facilityCapabilities(data: RecipeData): Array<CapabilityGroup> {
  const groups = new Map<string, Set<string>>()
  for (const r of data.recipes) {
    if (isWorldSource(r.source)) continue
    // Mines and harvesters only yield raw resources, which are gathered, not crafted.
    if (
      rawResource(r.output) &&
      r.inputs.length <= 1 &&
      r.source !== 'Water Pump'
    ) {
      continue
    }
    const set = groups.get(r.source) ?? new Set<string>()
    if (r.category) set.add(r.category)
    groups.set(r.source, set)
  }
  return [...groups.entries()]
    .map(([source, upgrades]) => ({ source, upgrades: [...upgrades].sort() }))
    .sort((a, b) => a.source.localeCompare(b.source))
}
