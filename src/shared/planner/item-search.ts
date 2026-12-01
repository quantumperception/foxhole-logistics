// Item search for the planner's picker. Forgiving about how players type (item shorthand,
// punctuation, plurals, small typos) and puts the single best match first, keeping the
// game's category order for the rest.

import { ITEM_CATEGORIES, categoryLabel } from './item-options'
import type { ItemCategoryId, ItemGroup, ItemOption } from './item-options'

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

const SHORTHAND = new Map<string, ReadonlyArray<string>>(
  Object.entries(ITEM_SHORTHAND).map(([k, v]) => [shorthandKey(k), v]),
)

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

interface Entry {
  option: ItemOption
  /** Original position, for stable ordering. */
  order: number
  /** Compact singular name, e.g. "basicmaterial", "762mm". */
  key: string
  words: Array<string>
  acronym: string
  /** Name, description, category, source and ingredients, normalized. */
  haystack: string
}

export interface ItemSearchIndex {
  entries: Array<Entry>
}

export function buildSearchIndex(
  options: ReadonlyArray<ItemOption>,
): ItemSearchIndex {
  return {
    entries: options.map((option, order) => {
      const name = normalize(option.name)
      const words = name.split(' ').filter(Boolean).map(singular)
      return {
        option,
        order,
        key: singular(compact(name)),
        words,
        acronym: words.map((w) => w[0]).join(''),
        haystack: normalize(
          [
            option.name,
            option.description ?? '',
            categoryLabel(option.category),
            option.source,
            option.sourceCategory ?? '',
            ...option.cost.map((c) => c.item),
          ].join(' '),
        ),
      }
    }),
  }
}

/** Scores: a name or shorthand match is 50 or more; 10 is a description/ingredient match. */
export const BEST_MATCH_MIN = 50

/** How well one item answers the query; 0 is no match. */
function score(
  e: Entry,
  q: { key: string; words: Array<string> },
  shorthand: { exact: Set<string>; fuzzy: Set<string> } | null,
): number {
  const name = e.option.name
  if (shorthand?.exact.size) {
    // The whole query is shorthand: it stands for those items, and what they go into.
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
  if (q.words.length === 1 && q.key.length >= 2 && e.acronym === q.key) {
    return 80
  }
  const prefix = (w: string) => e.words.some((n) => n.startsWith(w))
  if (q.words.every(prefix)) return 70
  if (e.key.includes(q.key)) return 60
  const fuzzy = (w: string) => prefix(w) || e.words.some((n) => isTypo(w, n))
  if (q.words.every(fuzzy)) return Math.max(best, BEST_MATCH_MIN)
  // Every word somewhere: in the name (typos allowed) or, exactly, in the details.
  if (q.words.every((w) => fuzzy(w) || e.haystack.includes(w))) {
    best = Math.max(best, 10)
  }
  return best
}

export interface ItemSearchResult {
  /** The one item that best answers a name or shorthand search; null otherwise. */
  best: ItemOption | null
  /** Every other match, in the game's category order. */
  groups: Array<ItemGroup>
  /** Matches in total, the best one included. */
  count: number
}

export function searchItems(
  index: ItemSearchIndex,
  query: string,
  category: ItemCategoryId | null,
): ItemSearchResult {
  const normalized = normalize(query)
  const q = {
    key: singular(compact(normalized)),
    words: normalized.split(' ').filter(Boolean).map(singular),
  }
  let shorthand: { exact: Set<string>; fuzzy: Set<string> } | null = null
  if (q.key !== '') {
    const exact = SHORTHAND.get(q.key)
    const fuzzy = new Set<string>()
    if (!exact) {
      for (const [key, targets] of SHORTHAND) {
        if (isTypo(q.key, key)) targets.forEach((t) => fuzzy.add(t))
      }
    }
    shorthand = { exact: new Set(exact ?? []), fuzzy }
  }

  const scored: Array<{ e: Entry; score: number }> = []
  for (const e of index.entries) {
    if (category && e.option.category !== category) continue
    const s = q.key === '' ? 1 : score(e, q, shorthand)
    if (s > 0) scored.push({ e, score: s })
  }

  let best: Entry | null = null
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

  const groups: Array<ItemGroup> = []
  for (const c of ITEM_CATEGORIES) {
    const list = scored
      .filter(({ e }) => e.option.category === c.id && e !== best)
      .map(({ e }) => e.option)
    if (list.length > 0)
      groups.push({ category: c.id, label: c.label, options: list })
  }
  return { best: best?.option ?? null, groups, count: scored.length }
}
