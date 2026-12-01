import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ITEM_CATEGORIES,
  buildItemOptions,
  categoryCounts,
  itemSummary,
  looseKey,
} from '#/shared/planner/item-options'
import { buildSearchIndex, searchItems } from '#/shared/planner/item-search'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ItemIconAtlas, ItemNameRow } from '#/shared/stockpile/types'

const readJson = <T>(rel: string): T =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'),
  ) as T
const data = readJson<RecipeData>('../../src/shared/data/recipes.json')
const catalog = readJson<Array<ItemNameRow>>(
  '../../src/shared/data/item-names.json',
)
const atlas = readJson<ItemIconAtlas>(
  '../../src/shared/data/item-icon-atlas.json',
)

const colonial = buildItemOptions(data, catalog, 'COLONIALS')
const warden = buildItemOptions(data, catalog, 'WARDENS')
const find = (name: string, list = colonial) => {
  const o = list.find((x) => x.name === name)
  if (!o) throw new Error(`no option ${name}`)
  return o
}

describe('item options', () => {
  it('describes an item with its category, icon, crate size, cost and source', () => {
    expect(find('7.62mm')).toMatchObject({
      code: 'RifleAmmo',
      category: 'SmallArms',
      description: 'Standard ammunition for rifles.',
      crateCapacity: 40,
      cost: [{ item: 'Basic Materials', qty: 80 }],
      source: 'Factory',
      sourceCategory: 'Small Arms',
      needsFacility: false,
      crateSeconds: 50,
      faction: 'BOTH',
      mpfable: true,
    })
    expect(find('7.62mm').icon).toBeTypeOf('number')
    expect(itemSummary(find('7.62mm'))).toBe(
      '40 per crate · 80 Basic Materials',
    )
  })

  it('costs loose materials per crate and flags facility-made items', () => {
    const bmats = find('Basic Materials')
    expect(bmats.source).toBe('Refinery')
    expect(bmats.cost).toEqual([{ item: 'Salvage', qty: 200 }])
    expect(bmats.crateSeconds).toBeCloseTo(48)
    expect(find('Processed Construction Materials').needsFacility).toBe(true)
  })

  it('only offers items the faction can make', () => {
    const colonialOnly = colonial.filter((o) => o.faction === 'COLONIALS')
    const wardenOnly = warden.filter((o) => o.faction === 'WARDENS')
    expect(colonialOnly.length).toBeGreaterThan(5)
    expect(wardenOnly.length).toBeGreaterThan(5)
    expect(colonial.some((o) => o.faction === 'WARDENS')).toBe(false)
    expect(
      warden.some((o) => colonialOnly.some((c) => c.name === o.name)),
    ).toBe(false)
  })

  it('never offers vehicles and lists each item once', () => {
    const vehicles = new Set(data.vehicles.map((v) => v.name))
    expect(colonial.some((o) => vehicles.has(o.name))).toBe(false)
    expect(new Set(colonial.map((o) => o.name)).size).toBe(colonial.length)
  })

  it('categorises nearly everything and points icons inside the atlas', () => {
    const other = colonial.filter((o) => o.category === 'Other')
    expect(other.length).toBeLessThan(colonial.length * 0.05)
    const withIcon = colonial.filter((o) => o.icon !== null)
    expect(withIcon.length).toBeGreaterThan(colonial.length * 0.9)
    expect(withIcon.every((o) => o.icon! >= 0 && o.icon! < atlas.count)).toBe(
      true,
    )
    expect(atlas.cols * atlas.rows).toBeGreaterThanOrEqual(atlas.count)
  })

  it('joins names that differ only in punctuation between sources', () => {
    expect(looseKey('ARC⧸RPG')).toBe(looseKey('ARC/RPG'))
    expect(looseKey('No.1 “The Liar” Submachine Gun')).toBe(
      looseKey('No.1 "The Liar" Submachine Gun'),
    )
    expect(looseKey('Loch Mór')).toBe('lochmor')
  })
})

describe('grouping and search', () => {
  const index = buildSearchIndex(colonial)

  it('groups every option in the game category order', () => {
    const { groups } = searchItems(index, '', null)
    const order = ITEM_CATEGORIES.map((c) => c.id)
    const seen = groups.map((g) => g.category)
    expect(seen).toEqual(order.filter((id) => seen.includes(id)))
    expect(groups.reduce((n, g) => n + g.options.length, 0)).toBe(
      colonial.length,
    )
    expect(groups[0]).toMatchObject({
      category: 'SmallArms',
      label: 'Small Arms',
    })
  })

  it('filters by category', () => {
    const { groups } = searchItems(index, '', 'Medical')
    expect(groups).toHaveLength(1)
    expect(groups[0].options.map((o) => o.name)).toContain('Bandages')
    expect(groups[0].options.every((o) => o.category === 'Medical')).toBe(true)
  })

  it('searches name, description, category and ingredients, all words required', () => {
    const names = (q: string) => {
      const r = searchItems(index, q, null)
      return [
        ...(r.best ? [r.best.name] : []),
        ...r.groups.flatMap((g) => g.options.map((o) => o.name)),
      ]
    }
    expect(names('7.62')).toContain('7.62mm')
    expect(names('  BANDAGES ')[0]).toBe('Bandages')
    // By what it is for, from the description.
    expect(names('ammunition rifles')).toContain('7.62mm')
    // By ingredient.
    expect(names('sulfur').length).toBeGreaterThan(0)
    expect(names('zzzz-no-such-item')).toEqual([])
    // Search and category combine.
    expect(searchItems(index, 'bandages', 'SmallArms').count).toBe(0)
  })

  it('counts options per category for the filter chips', () => {
    const counts = categoryCounts(colonial)
    expect(counts.get('Medical')).toBe(5)
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(
      colonial.length,
    )
  })
})
