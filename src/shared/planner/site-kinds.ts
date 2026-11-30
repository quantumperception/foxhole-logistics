// Where a task can happen. World buildings are structures from the War API; anything else
// (facilities) only exists as a pinned site with a matching capability.

export type SiteKind =
  | { type: 'world'; iconTypes: Array<number>; label: string }
  | { type: 'pinned'; capability: string; label: string }

/** Recipe sources that are world structures, and the iconTypes that provide them. */
const WORLD_SOURCES: Record<string, Array<number>> = {
  Refinery: [17],
  Factory: [34],
  Garage: [12],
  Shipyard: [18],
  'Construction Yard': [39],
  'Mass Production Factory': [51],
}

export const MPF_SOURCE = 'Mass Production Factory'

/** Pinned site capability: ships load and unload here, so it is a port. */
export const DOCK_CAPABILITY = 'Dock'

/** Pinned site capability: trains load and unload here (a crane is assumed). */
export const RAIL_STATION_CAPABILITY = 'Rail station'

export function isWorldSource(source: string): boolean {
  return source in WORLD_SOURCES
}

/** Capability string a pinned site must have to run a facility recipe. */
export function capabilityOf(source: string, category: string | null): string {
  return category ? `${source}/${category}` : source
}

/** A site with "Metalworks Factory/Blast Furnace" can also run plain "Metalworks Factory". */
export function hasCapability(
  capabilities: ReadonlySet<string> | ReadonlyArray<string>,
  needed: string,
): boolean {
  const list = [...capabilities]
  if (list.includes(needed)) return true
  if (needed.includes('/')) return false
  return list.some((c) => c.startsWith(`${needed}/`))
}

export function siteKindFor(source: string, category: string | null): SiteKind {
  if (isWorldSource(source)) {
    return { type: 'world', iconTypes: WORLD_SOURCES[source], label: source }
  }
  const capability = capabilityOf(source, category)
  return {
    type: 'pinned',
    capability,
    label: capability.replace('/', ' with '),
  }
}

export interface RawResource {
  item: string
  fields: Array<number>
  mines: Array<number>
  /** Facility capability that yields it when no world site does. */
  capability?: string
}

/** Resources that are gathered, not crafted. Their mine/harvester recipes are ignored. */
export const RAW_RESOURCES: ReadonlyArray<RawResource> = [
  { item: 'Salvage', fields: [20], mines: [38] },
  { item: 'Components', fields: [21], mines: [40] },
  { item: 'Sulfur', fields: [23], mines: [32] },
  { item: 'Coal', fields: [61], mines: [] },
  { item: 'Oil', fields: [62], mines: [75] },
  { item: 'Water', fields: [], mines: [], capability: 'Water Pump' },
]

const RAW_BY_ITEM = new Map(RAW_RESOURCES.map((r) => [r.item, r]))

export function rawResource(item: string): RawResource | undefined {
  return RAW_BY_ITEM.get(item)
}

export function gatherSiteKind(
  raw: RawResource,
  allowMines: boolean,
): SiteKind {
  const iconTypes = allowMines ? [...raw.fields, ...raw.mines] : [...raw.fields]
  if (iconTypes.length === 0 && raw.capability) {
    return { type: 'pinned', capability: raw.capability, label: raw.capability }
  }
  return { type: 'world', iconTypes, label: `${raw.item} field` }
}

export const MINE_ICON_TYPES = new Set([32, 38, 40, 75])
