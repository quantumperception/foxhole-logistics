// Options for the planner's item picker: every deliverable item with the details a player
// uses to recognise it (category, icon, crate size, cost, where it is made).

import { isWorldSource } from './site-kinds'
import type { ItemNameRow } from '../stockpile/types'
import type { ItemQty, RecipeData, RecipeRow } from './recipe-types'
import type { Faction } from './requirements'

export type ItemCategoryId =
  | 'SmallArms'
  | 'HeavyArms'
  | 'HeavyAmmo'
  | 'Utility'
  | 'Medical'
  | 'Supplies'
  | 'Uniforms'
  | 'Parts'
  | 'Other'

/** Display order and labels, following the game's stockpile tabs. */
export const ITEM_CATEGORIES: ReadonlyArray<{
  id: ItemCategoryId
  label: string
}> = [
  { id: 'SmallArms', label: 'Small Arms' },
  { id: 'HeavyArms', label: 'Heavy Arms' },
  { id: 'HeavyAmmo', label: 'Heavy Ammunition' },
  { id: 'Utility', label: 'Utility' },
  { id: 'Medical', label: 'Medical' },
  { id: 'Supplies', label: 'Supplies' },
  { id: 'Uniforms', label: 'Uniforms' },
  { id: 'Parts', label: 'Parts' },
  { id: 'Other', label: 'Other' },
]

const CATEGORY_IDS = new Set<string>(ITEM_CATEGORIES.map((c) => c.id))

export function categoryLabel(id: ItemCategoryId): string {
  return ITEM_CATEGORIES.find((c) => c.id === id)?.label ?? id
}

export interface ItemOption {
  /** Name the planner and recipes use. */
  name: string
  code: string | null
  category: ItemCategoryId
  /** Cell in the item icon atlas; null when there is no icon. */
  icon: number | null
  description: string | null
  crateCapacity: number
  /** Inputs for one crate. */
  cost: Array<ItemQty>
  /** Building that makes it, e.g. "Factory". */
  source: string
  /** Factory queue or facility upgrade it needs. */
  sourceCategory: string | null
  /** Made at a player facility rather than a world structure. */
  needsFacility: boolean
  /** Seconds to produce one crate; null when unknown. */
  crateSeconds: number | null
  faction: 'BOTH' | Faction
  mpfable: boolean
}

/**
 * Loose key for joining wiki names to catalog names: the two sources disagree on quote
 * style and on slash characters ("ARC/RPG" vs "ARC⧸RPG").
 */
export function looseKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/** Wiki factory queue names for items the catalog does not know. */
const QUEUE_TO_CATEGORY: Record<string, ItemCategoryId> = {
  'small arms': 'SmallArms',
  'heavy arms': 'HeavyArms',
  'heavy ammunition': 'HeavyAmmo',
  utility: 'Utility',
  utilities: 'Utility',
  medical: 'Medical',
  supplies: 'Supplies',
  uniforms: 'Uniforms',
}

export function pickRecipe(recipes: ReadonlyArray<RecipeRow>): RecipeRow {
  // The recipe a player would normally use: a world structure first, then lowest rank.
  return [...recipes].sort(
    (a, b) =>
      Number(isWorldSource(b.source)) - Number(isWorldSource(a.source)) ||
      a.rank - b.rank,
  )[0]
}

export function buildItemOptions(
  data: RecipeData,
  catalog: ReadonlyArray<ItemNameRow>,
  faction: Faction,
): Array<ItemOption> {
  const vehicles = new Set(data.vehicles.map((v) => v.name))
  const byKey = new Map<string, ItemNameRow>()
  for (const row of catalog) {
    const key = looseKey(row.name)
    if (!byKey.has(key)) byKey.set(key, row)
  }

  const byItem = new Map<string, Array<RecipeRow>>()
  for (const r of data.recipes) {
    if (!r.crateCapacity || vehicles.has(r.output)) continue
    if (r.faction !== 'BOTH' && r.faction !== faction) continue
    const list = byItem.get(r.output)
    if (list) list.push(r)
    else byItem.set(r.output, [r])
  }

  const options: Array<ItemOption> = []
  for (const [name, recipes] of byItem) {
    const recipe = pickRecipe(recipes)
    const row = byKey.get(looseKey(name))
    const fromCatalog =
      row?.category && CATEGORY_IDS.has(row.category)
        ? (row.category as ItemCategoryId)
        : null
    const fromQueue = recipe.category
      ? QUEUE_TO_CATEGORY[recipe.category.toLowerCase()]
      : undefined
    const perBatchCrates = recipe.crate
      ? recipe.outputQty
      : recipe.outputQty / (recipe.crateCapacity ?? 1)
    options.push({
      name,
      code: row?.code ?? null,
      category: fromCatalog ?? fromQueue ?? 'Other',
      icon: row?.icon ?? null,
      description: row?.description ?? null,
      crateCapacity: recipe.crateCapacity ?? 1,
      // Loose materials (refinery output) are costed per crate's worth.
      cost: recipe.inputs.map((i) => ({
        item: i.item,
        qty: Math.ceil(i.qty / perBatchCrates),
      })),
      source: recipe.source,
      sourceCategory: recipe.category,
      needsFacility: !isWorldSource(recipe.source),
      crateSeconds:
        recipe.timeSec === null ? null : recipe.timeSec / perBatchCrates,
      faction: recipe.faction,
      mpfable: recipe.mpfable,
    })
  }
  return options.sort((a, b) => a.name.localeCompare(b.name))
}

export interface ItemGroup {
  category: ItemCategoryId
  label: string
  options: Array<ItemOption>
}

/** How many options each category holds, for a picker's chips. */
export function categoryCounts<TCategory extends string>(
  options: ReadonlyArray<{ category: TCategory }>,
): Map<TCategory, number> {
  const counts = new Map<TCategory, number>()
  for (const o of options)
    counts.set(o.category, (counts.get(o.category) ?? 0) + 1)
  return counts
}

/** One-line summary shown under an item's name. */
export function itemSummary(o: ItemOption): string {
  const cost = o.cost.map((c) => `${c.qty.toLocaleString('en-US')} ${c.item}`)
  return [`${o.crateCapacity} per crate`, ...cost].join(' · ')
}
