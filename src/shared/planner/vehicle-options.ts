// Options for the planner's vehicle picker: every vehicle the faction can build, with the
// details a player uses to recognise it (class, icon, cost, where it is made, speed, and
// whether it rides a train or ship), and the search over them.

import { looseKey, pickRecipe } from './item-options'
import { createSearchIndex, searchOptions } from './item-search'
import { canCarry } from './shippable'
import { isWorldSource } from './site-kinds'
import type { SearchIndex, SearchResult } from './item-search'
import type { ItemNameRow } from '../stockpile/types'
import type {
  ItemQty,
  RecipeData,
  RecipeRow,
  ShippableSize,
} from './recipe-types'
import type { Faction } from './requirements'

export type VehicleCategoryId =
  | 'Logistics'
  | 'Light'
  | 'Armoured'
  | 'Tanks'
  | 'FieldWeapons'
  | 'Trains'
  | 'Naval'
  | 'Aircraft'
  | 'Other'

/** Display order and labels: haulers first, since most runs deliver one of those. */
export const VEHICLE_CATEGORIES: ReadonlyArray<{
  id: VehicleCategoryId
  label: string
}> = [
  { id: 'Logistics', label: 'Logistics' },
  { id: 'Light', label: 'Light Vehicles' },
  { id: 'Armoured', label: 'Armoured' },
  { id: 'Tanks', label: 'Tanks' },
  { id: 'FieldWeapons', label: 'Field Weapons' },
  { id: 'Trains', label: 'Trains' },
  { id: 'Naval', label: 'Naval' },
  { id: 'Aircraft', label: 'Aircraft' },
  { id: 'Other', label: 'Other' },
]

/** Vehicle type (the wiki's class, e.g. "Half-Track") to picker category; first match wins. */
const TYPE_RULES: ReadonlyArray<[RegExp, VehicleCategoryId]> = [
  [/Aircraft Carrier/, 'Naval'],
  [/Aircraft/, 'Aircraft'],
  [/Armoured Car|Half-Track|Tankette|APC/, 'Armoured'],
  [/Tank$|^Mech$/, 'Tanks'],
  [/^(Large |Heavy )?Field /, 'FieldWeapons'],
  [/boat|ship|submarine|barge|freighter|frigate|destroyer/i, 'Naval'],
  [/Locomotive|Caboose| Car$/, 'Trains'],
  [/Truck|Tanker|Trailer|Crane|Harvester|Construction Vehicle/, 'Logistics'],
  [
    /Utility Vehicle|Motorcycle|Bicycle|Bus|Ambulance|Fire Engine|Relic Vehicle/,
    'Light',
  ],
]

export function vehicleCategory(type: string | null): VehicleCategoryId {
  if (!type) return 'Other'
  return TYPE_RULES.find(([re]) => re.test(type))?.[1] ?? 'Other'
}

export function vehicleCategoryLabel(id: VehicleCategoryId): string {
  return VEHICLE_CATEGORIES.find((c) => c.id === id)?.label ?? id
}

export interface VehicleOption {
  name: string
  code: string | null
  category: VehicleCategoryId
  /** The wiki's class, e.g. "Half-Track"; null when unknown. */
  type: string | null
  /** Cell in the item icon atlas; null when there is no icon. */
  icon: number | null
  description: string | null
  /** Materials for one vehicle. */
  cost: Array<ItemQty>
  /** The vehicle this one is upgraded from, which the build uses up. */
  upgradeOf: string | null
  /** Building that makes it, e.g. "Garage". */
  source: string
  /** Assembly line or upgrade it needs. */
  sourceCategory: string | null
  /** Made at a player facility rather than a world structure. */
  needsFacility: boolean
  /** Seconds to build; null when it is hammered together. */
  buildSeconds: number | null
  faction: RecipeRow['faction']
  mpfable: boolean
  /** Road speed in km/h; null when unknown. */
  speedKmh: number | null
  /** Inventory slots; null when unknown. */
  slots: number | null
  shippableSize: ShippableSize | null
}

export function buildVehicleOptions(
  data: RecipeData,
  catalog: ReadonlyArray<ItemNameRow>,
  faction: Faction,
): Array<VehicleOption> {
  const byCode = new Map<string, ItemNameRow>()
  const byKey = new Map<string, ItemNameRow>()
  for (const row of catalog) {
    if (row.code && !byCode.has(row.code)) byCode.set(row.code, row)
    const key = looseKey(row.name)
    if (!byKey.has(key)) byKey.set(key, row)
  }
  const factionOk = (f: string) => f === 'BOTH' || f === faction

  const recipesFor = new Map<string, Array<RecipeRow>>()
  for (const r of data.recipes) {
    if (!factionOk(r.faction)) continue
    const list = recipesFor.get(r.output)
    if (list) list.push(r)
    else recipesFor.set(r.output, [r])
  }

  const options: Array<VehicleOption> = []
  for (const v of data.vehicles) {
    const recipes = recipesFor.get(v.name)
    if (!recipes || !factionOk(v.faction)) continue
    const recipe = pickRecipe(recipes)
    // Codenames are exact; names differ between sources in quote style.
    const row =
      (v.codename ? byCode.get(v.codename) : undefined) ??
      byKey.get(looseKey(v.name))
    options.push({
      name: v.name,
      code: v.codename,
      category: vehicleCategory(v.type),
      type: v.type,
      icon: row?.icon ?? null,
      description: row?.description ?? null,
      cost: recipe.inputs,
      upgradeOf: recipe.inputVehicle,
      source: recipe.source,
      sourceCategory: recipe.category,
      needsFacility: !isWorldSource(recipe.source),
      buildSeconds: recipe.hammer ? null : recipe.timeSec,
      faction: v.faction,
      mpfable: recipe.mpfable,
      speedKmh: v.speed === null ? null : Math.round(v.speed * 3.6),
      slots: v.slots,
      shippableSize: v.shippableSize,
    })
  }
  return options.sort((a, b) => a.name.localeCompare(b.name))
}

/** One-line summary shown under a vehicle's name: its class and what it costs. */
export function vehicleSummary(o: VehicleOption): string {
  const cost = o.cost.map((c) => `${c.qty.toLocaleString('en-US')} ${c.item}`)
  return [o.type, o.upgradeOf ? `from ${o.upgradeOf}` : null, ...cost]
    .filter(Boolean)
    .join(' · ')
}

/** Speed, slots and whether it rides a train or ship, for the details card. */
export function vehicleStats(o: VehicleOption): string {
  const carried = canCarry('Flatbed Car', o)
  return [
    o.speedKmh !== null ? `${o.speedKmh} km/h on road` : null,
    o.slots ? `${o.slots} slot${o.slots === 1 ? '' : 's'}` : null,
    carried
      ? 'rides a flatbed car or ship'
      : o.shippableSize !== null
        ? 'too big for a train or ship'
        : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Names players use for vehicle classes beyond the class's own name and initials (which
 * already match: "luv", "ht", "acv").
 */
const TYPE_NICKNAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  Truck: ['logi truck'],
  'Light Utility Vehicle': ['jeep'],
  'Armoured Car': ['armored car'],
  'Relic Armoured Car': ['armored car'],
  'Half-Track': ['halftrack'],
  'Fuel Tanker': ['fuel truck'],
  'Heavy-Duty Truck': ['heavy truck'],
  'Field AT Gun': ['atg', 'anti tank gun'],
  'Field AT Rifle': ['anti tank rifle'],
  'Transport Bus': ['bus'],
}

export type VehicleSearchIndex = SearchIndex<VehicleOption, VehicleCategoryId>

export function buildVehicleSearchIndex(
  options: ReadonlyArray<VehicleOption>,
): VehicleSearchIndex {
  return createSearchIndex(options, {
    categories: VEHICLE_CATEGORIES,
    details: (o) => [
      o.source,
      o.sourceCategory ?? '',
      o.upgradeOf ?? '',
      ...o.cost.map((c) => c.item),
    ],
    aliases: (o) => (o.type ? [o.type, ...(TYPE_NICKNAMES[o.type] ?? [])] : []),
  })
}

export function searchVehicles(
  index: VehicleSearchIndex,
  query: string,
  category: VehicleCategoryId | null,
): SearchResult<VehicleOption, VehicleCategoryId> {
  return searchOptions(index, query, category)
}
