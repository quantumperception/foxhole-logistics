// Search for the planner's item and vehicle pickers. Forgiving about how players type
// (shorthand, punctuation, plurals, small typos) and puts the single best match first,
// keeping the game's category order for the rest.

import { ITEM_CATEGORIES } from './item-options'
import type { ItemCategoryId, ItemOption } from './item-options'

/**
 * Item shorthand: player nicknames for items, each to the item names it stands for. Keys
 * are compared after `shorthandKey`, so "b mats", "BMats" and "bmat" are the same key.
 */
export const ITEM_SHORTHAND: Readonly<Record<string, ReadonlyArray<string>>> = {
  bmats: ['Basic Materials'],
  basics: ['Basic Materials'],
  rmats: ['Refined Materials'],
  emats: ['Explosive Powder'],
  hemats: ['Heavy Explosive Powder'],
  heavy_explosives: ['Heavy Explosive Powder'],
  cmats: ['Construction Materials'],
  pcmats: ['Processed Construction Materials'],
  pcm: ['Processed Construction Materials'],
  scmats: ['Steel Construction Materials'],
  amats: [
    'Assembly Materials I',
    'Assembly Materials II',
    'Assembly Materials III',
    'Assembly Materials IV',
    'Assembly Materials V',
  ],
  amat1: ['Assembly Materials I'],
  amat2: ['Assembly Materials II'],
  amat3: ['Assembly Materials III'],
  amat4: ['Assembly Materials IV'],
  amat5: ['Assembly Materials V'],
  shirts: ['Soldier Supplies'],
  soldier_supps: ['Soldier Supplies'],
  msupps: ['Maintenance Supplies'],
  msups: ['Maintenance Supplies'],
  maint_supps: ['Maintenance Supplies'],
  fuel: ['Petrol', 'Diesel'],
  fak: ['First Aid Kit'],
  binos: ['Binoculars'],
  filters: ['Gas Mask Filter'],
  sticky: ['Anti-Tank Sticky Bomb'],
  stickies: ['Anti-Tank Sticky Bomb'],
  frags: ['A3 Harpa Fragmentation Grenade', 'Bomastone Grenade'],
  rifle_ammo: ['7.62mm'],
  smg_ammo: ['9mm'],
  pistol_ammo: ['8mm'],
  revolver_ammo: ['.44 Mag'],
  mg_ammo: ['12.7mm'],
  shotgun_ammo: ['Buckshot'],
  arty: ['120mm', '150mm', '300mm'],
  arty_shells: ['120mm', '150mm', '300mm'],
}

/** Lower case, accents and punctuation gone, single spaces. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** "materials" and "material" are the same word to a searcher. */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss')
    ? word.slice(0, -1)
    : word
}

const compact = (normalized: string) => normalized.replace(/ /g, '')

/** The form shorthand keys and queries are compared in. */
export function shorthandKey(text: string): string {
  return singular(compact(normalize(text.replace(/_/g, ' '))))
}

/** Typos tolerated in a word of this length: none when short, more when long. */
function typoBudget(length: number): number {
  return length < 4 ? 0 : length < 8 ? 1 : 2
}

/** Optimal string alignment distance, giving up once it exceeds `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: Array<number> = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prev2[j - 2] + 1)
      }
      row.push(d)
      best = Math.min(best, d)
    }
    if (best > max) return max + 1
    prev2 = prev
    prev = row
  }
  return prev[b.length]
}

const isTypo = (typed: string, word: string) =>
  editDistance(typed, word, typoBudget(typed.length)) <=
  typoBudget(typed.length)

/** Anything a picker searches: items and vehicles. */
export interface SearchOption<TCategory extends string> {
  name: string
  category: TCategory
  description: string | null
}

export interface SearchConfig<T, TCategory extends string> {
  /** Display order and labels of the categories results are grouped in. */
  categories: ReadonlyArray<{ id: TCategory; label: string }>
  /** Other text a query word may be found in: source, ingredients, and so on. */
  details: (option: T) => ReadonlyArray<string>
  /**
   * Other names for the option, such as a vehicle's type. They match like the name but
   * never make the option the best match, since many options share one.
   */
  aliases?: (option: T) => ReadonlyArray<string>
  /** Nicknames, each to the option names it stands for. */
  shorthand?: Readonly<Record<string, ReadonlyArray<string>>>
}

interface Words {
  /** Compact singular form, e.g. "basicmaterial", "762mm". */
  key: string
  words: Array<string>
  acronym: string
}

function toWords(text: string): Words {
  const normalized = normalize(text)
  const words = normalized.split(' ').filter(Boolean).map(singular)
  return {
    key: singular(compact(normalized)),
    words,
    acronym: words.map((w) => w[0]).join(''),
  }
}

interface Entry<T> extends Words {
  option: T
  /** Original position, for stable ordering. */
  order: number
  aliases: Array<Words>
  /** Name, description, category, aliases and details, normalized. */
  haystack: string
}

export interface SearchIndex<T, TCategory extends string> {
  entries: Array<Entry<T>>
  categories: ReadonlyArray<{ id: TCategory; label: string }>
  shorthand: Map<string, ReadonlyArray<string>>
}

export function createSearchIndex<
  T extends SearchOption<TCategory>,
  TCategory extends string,
>(
  options: ReadonlyArray<T>,
  config: SearchConfig<T, TCategory>,
): SearchIndex<T, TCategory> {
  const label = (id: TCategory) =>
    config.categories.find((c) => c.id === id)?.label ?? id
  return {
    categories: config.categories,
    shorthand: new Map(
      Object.entries(config.shorthand ?? {}).map(([k, v]) => [
        shorthandKey(k),
        v,
      ]),
    ),
    entries: options.map((option, order) => {
      const aliases = config.aliases?.(option) ?? []
      return {
        ...toWords(option.name),
        option,
        order,
        aliases: aliases.map(toWords),
        haystack: normalize(
          [
            option.name,
            option.description ?? '',
            label(option.category),
            ...aliases,
            ...config.details(option),
          ].join(' '),
        ),
      }
    }),
  }
}

/** Scores: a name or shorthand match is 50 or more; 10 is a description/ingredient match. */
export const BEST_MATCH_MIN = 50
/** An alias match: listed above detail matches, never the best match. */
const ALIAS_SCORE = 30

/** How well one option answers the query; 0 is no match. */
function score<T extends SearchOption<string>>(
  e: Entry<T>,
  q: { key: string; words: Array<string> },
  shorthand: { exact: Set<string>; fuzzy: Set<string> } | null,
): number {
  const name = e.option.name
  if (shorthand?.exact.size) {
    // The whole query is shorthand: it stands for those options, and what they go into.
    if (shorthand.exact.has(name)) return 100
    for (const target of shorthand.exact) {
      if (e.haystack.includes(normalize(target))) return 10
    }
    return 0
  }
  let best = shorthand?.fuzzy.has(name) ? BEST_MATCH_MIN : 0
  if (q.key === '') return best
  if (e.key === q.key) return 100
  if (e.key.startsWith(q.key)) return 90
  const acronym = (w: Words) =>
    q.words.length === 1 && q.key.length >= 2 && w.acronym === q.key
  if (acronym(e)) return 80
  const prefix = (w: Words, typed: string) =>
    w.words.some((n) => n.startsWith(typed))
  if (q.words.every((t) => prefix(e, t))) return 70
  // Two letters inside a word are usually chance ("ht" in "fighting"), not intent.
  if (q.key.length >= 3 && e.key.includes(q.key)) return 60
  const fuzzy = (w: Words, typed: string) =>
    prefix(w, typed) || w.words.some((n) => isTypo(typed, n))
  if (q.words.every((t) => fuzzy(e, t))) return Math.max(best, BEST_MATCH_MIN)
  const alias = e.aliases.some(
    (a) =>
      a.key.startsWith(q.key) ||
      acronym(a) ||
      q.words.every((t) => fuzzy(a, t)),
  )
  if (alias) return Math.max(best, ALIAS_SCORE)
  // Every word somewhere: in the name (typos allowed) or, exactly, in the details.
  if (q.words.every((t) => fuzzy(e, t) || e.haystack.includes(t))) {
    best = Math.max(best, 10)
  }
  return best
}

export interface SearchGroup<T, TCategory extends string> {
  category: TCategory
  label: string
  options: Array<T>
}

export interface SearchResult<T, TCategory extends string> {
  /** The one option that best answers a name or shorthand search; null otherwise. */
  best: T | null
  /** Every other match, in the categories' order. */
  groups: Array<SearchGroup<T, TCategory>>
  /** Matches in total, the best one included. */
  count: number
}

export function searchOptions<
  T extends SearchOption<TCategory>,
  TCategory extends string,
>(
  index: SearchIndex<T, TCategory>,
  query: string,
  category: TCategory | null,
): SearchResult<T, TCategory> {
  const normalized = normalize(query)
  const q = {
    key: singular(compact(normalized)),
    words: normalized.split(' ').filter(Boolean).map(singular),
  }
  let shorthand: { exact: Set<string>; fuzzy: Set<string> } | null = null
  if (q.key !== '') {
    const exact = index.shorthand.get(q.key)
    const fuzzy = new Set<string>()
    if (!exact) {
      for (const [key, targets] of index.shorthand) {
        if (isTypo(q.key, key)) targets.forEach((t) => fuzzy.add(t))
      }
    }
    shorthand = { exact: new Set(exact ?? []), fuzzy }
  }

  const scored: Array<{ e: Entry<T>; score: number }> = []
  for (const e of index.entries) {
    if (category && e.option.category !== category) continue
    const s = q.key === '' ? 1 : score(e, q, shorthand)
    if (s > 0) scored.push({ e, score: s })
  }

  let best: Entry<T> | null = null
  let bestScore = 0
  for (const { e, score: s } of scored) {
    if (s < BEST_MATCH_MIN) continue
    if (
      !best ||
      s > bestScore ||
      (s === bestScore &&
        (e.option.name.length < best.option.name.length ||
          (e.option.name.length === best.option.name.length &&
            e.order < best.order)))
    ) {
      best = e
      bestScore = s
    }
  }

  const groups: Array<SearchGroup<T, TCategory>> = []
  for (const c of index.categories) {
    const list = scored
      .filter(({ e }) => e.option.category === c.id && e !== best)
      .map(({ e }) => e.option)
    if (list.length > 0)
      groups.push({ category: c.id, label: c.label, options: list })
  }
  return { best: best?.option ?? null, groups, count: scored.length }
}

export type ItemSearchIndex = SearchIndex<ItemOption, ItemCategoryId>

export function buildSearchIndex(
  options: ReadonlyArray<ItemOption>,
): ItemSearchIndex {
  return createSearchIndex(options, {
    categories: ITEM_CATEGORIES,
    details: (o) => [
      o.source,
      o.sourceCategory ?? '',
      ...o.cost.map((c) => c.item),
    ],
    shorthand: ITEM_SHORTHAND,
  })
}

export type ItemSearchResult = SearchResult<ItemOption, ItemCategoryId>

export function searchItems(
  index: ItemSearchIndex,
  query: string,
  category: ItemCategoryId | null,
): ItemSearchResult {
  return searchOptions(index, query, category)
}
