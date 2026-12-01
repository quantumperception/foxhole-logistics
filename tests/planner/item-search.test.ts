import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ITEM_CATEGORIES,
  buildItemOptions,
} from '#/shared/planner/item-options'
import {
  ITEM_SHORTHAND,
  buildSearchIndex,
  editDistance,
  searchItems,
  shorthandKey,
} from '#/shared/planner/item-search'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ItemNameRow } from '#/shared/stockpile/types'

const readJson = <T>(rel: string): T =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'),
  ) as T
const data = readJson<RecipeData>('../../src/shared/data/recipes.json')
const catalog = readJson<Array<ItemNameRow>>(
  '../../src/shared/data/item-names.json',
)

const colonial = buildItemOptions(data, catalog, 'COLONIALS')
const warden = buildItemOptions(data, catalog, 'WARDENS')
const index = buildSearchIndex(colonial)
const best = (q: string) => searchItems(index, q, null).best?.name ?? null
const rest = (q: string) =>
  searchItems(index, q, null).groups.flatMap((g) =>
    g.options.map((o) => o.name),
  )

describe('best match', () => {
  it.each([
    ['basic materials', 'Basic Materials'],
    ['Basic Material', 'Basic Materials'],
    ['bmats', 'Basic Materials'],
    ['b mats', 'Basic Materials'],
    ['BMat', 'Basic Materials'],
    ['rmats', 'Refined Materials'],
    ['emats', 'Explosive Powder'],
    ['hemats', 'Heavy Explosive Powder'],
    ['pcmats', 'Processed Construction Materials'],
    ['shirts', 'Soldier Supplies'],
    ['msupps', 'Maintenance Supplies'],
    ['amats', 'Assembly Materials I'],
    ['bandges', 'Bandages'],
    ['bandages', 'Bandages'],
    ['762', '7.62mm'],
    ['7.62', '7.62mm'],
    ['rifle ammo', '7.62mm'],
    ['bm', 'Basic Materials'],
    ['hep', 'Heavy Explosive Powder'],
  ])('%s → %s', (query, name) => {
    expect(best(query)).toBe(name)
  })

  it('puts the item itself first, then what is made from it in category order', () => {
    const result = searchItems(index, 'basic materials', null)
    expect(result.best?.name).toBe('Basic Materials')
    // 7.62mm costs Basic Materials, so it still matches, after the best match.
    expect(rest('basic materials')).toContain('7.62mm')
    expect(rest('basic materials')).not.toContain('Basic Materials')
    const order = ITEM_CATEGORIES.map((c) => c.id)
    const seen = result.groups.map((g) => g.category)
    expect(seen).toEqual(order.filter((id) => seen.includes(id)))
    for (const g of result.groups) {
      const names = g.options.map((o) => o.name)
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    }
  })

  it('shorthand also finds what the item goes into', () => {
    expect(rest('bmats')).toContain('7.62mm')
  })

  it('has no best match for a description or ingredient search', () => {
    expect(best('ammunition rifles')).toBeNull()
    expect(rest('ammunition rifles')).toContain('7.62mm')
  })

  it('respects the category chip, even for the best match', () => {
    const r = searchItems(index, 'bmats', 'SmallArms')
    expect(r.best).toBeNull()
    expect(r.groups.flatMap((g) => g.options.map((o) => o.name))).toContain(
      '7.62mm',
    )
  })

  it('needs every word, and tolerates typos only in names', () => {
    expect(best('zzzz-no-such-item')).toBeNull()
    expect(rest('zzzz-no-such-item')).toEqual([])
    expect(searchItems(index, 'bandages', 'SmallArms').count).toBe(0)
  })

  it('lists everything, with no best match, for an empty query', () => {
    const r = searchItems(index, '   ', null)
    expect(r.best).toBeNull()
    expect(r.count).toBe(colonial.length)
  })
})

describe('item shorthand', () => {
  it('only names items that exist', () => {
    const names = new Set([...colonial, ...warden].map((o) => o.name))
    for (const [key, targets] of Object.entries(ITEM_SHORTHAND)) {
      for (const t of targets) expect(names, `${key} → ${t}`).toContain(t)
    }
  })

  it('compares keys loosely', () => {
    expect(shorthandKey('B Mats')).toBe(shorthandKey('bmat'))
    expect(shorthandKey('rifle_ammo')).toBe(shorthandKey('Rifle Ammo'))
  })
})

describe('edit distance', () => {
  it('counts a swap as one edit and gives up past the budget', () => {
    expect(editDistance('bnadage', 'bandage', 1)).toBe(1)
    expect(editDistance('bandge', 'bandage', 1)).toBe(1)
    expect(editDistance('abc', 'xyz', 1)).toBe(2)
  })
})
