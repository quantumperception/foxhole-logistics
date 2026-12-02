import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildVehicleOptions,
  buildVehicleSearchIndex,
  searchVehicles,
  vehicleCategory,
  vehicleStats,
  vehicleSummary,
} from '#/shared/planner/vehicle-options'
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

const colonial = buildVehicleOptions(data, catalog, 'COLONIALS')
const warden = buildVehicleOptions(data, catalog, 'WARDENS')
const index = buildVehicleSearchIndex(colonial)
const names = (q: string) => {
  const r = searchVehicles(index, q, null)
  return [
    ...(r.best ? [r.best.name] : []),
    ...r.groups.flatMap((g) => g.options.map((o) => o.name)),
  ]
}

describe('vehicle options', () => {
  it('lists the vehicles each faction can build, and only those', () => {
    const ok = (f: string, faction: string) => f === 'BOTH' || f === faction
    for (const [faction, options] of [
      ['COLONIALS', colonial],
      ['WARDENS', warden],
    ] as const) {
      const buildable = new Set(
        data.recipes.filter((r) => ok(r.faction, faction)).map((r) => r.output),
      )
      const expected = data.vehicles
        .filter((v) => ok(v.faction, faction) && buildable.has(v.name))
        .map((v) => v.name)
        .sort((a, b) => a.localeCompare(b))
      expect(options.map((o) => o.name)).toEqual(expected)
    }
    expect(colonial.map((o) => o.name)).toContain('R-1 Hauler')
    expect(colonial.map((o) => o.name)).not.toContain('Dunne Transport')
  })

  it('puts every buildable vehicle in a category, most with an icon', () => {
    const all = [...colonial, ...warden]
    for (const o of all) {
      expect(o.category, `${o.name} (${o.type})`).not.toBe('Other')
    }
    // Vehicles newer than the icon set have none; the picker shows an initial.
    const withIcon = all.filter((o) => o.icon !== null).length
    expect(withIcon / all.length).toBeGreaterThan(0.6)
  })

  it.each([
    ['Truck', 'Logistics'],
    ['Light Utility Vehicle', 'Light'],
    ['Half-Track', 'Armoured'],
    ['Destroyer Tank', 'Tanks'],
    ['Destroyer', 'Naval'],
    ['Gunboat', 'Naval'],
    ['Aircraft Carrier', 'Naval'],
    ['Fighter Aircraft', 'Aircraft'],
    ['Combat Car', 'Trains'],
    ['Armoured Car', 'Armoured'],
    ['Large Field Mortar', 'FieldWeapons'],
    [null, 'Other'],
  ])('files a %s under %s', (type, category) => {
    expect(vehicleCategory(type)).toBe(category)
  })

  it('describes cost, upgrades and how it travels', () => {
    const hauler = colonial.find((o) => o.name === 'R-1 Hauler')!
    expect(vehicleSummary(hauler)).toBe('Truck · 100 Basic Materials')
    expect(vehicleStats(hauler)).toMatch(/km\/h on road/)
    const hoplite = colonial.find((o) => o.name === 'HH-b “Hoplite”')!
    expect(hoplite.upgradeOf).toBe('HH-a “Javelin”')
    expect(hoplite.needsFacility).toBe(true)
    expect(vehicleSummary(hoplite)).toContain('from HH-a “Javelin”')
  })
})

describe('vehicle search', () => {
  it('finds a vehicle by its name', () => {
    expect(searchVehicles(index, 'hauler', null).best?.name).toBe('R-1 Hauler')
    expect(searchVehicles(index, 'javelin', null).best?.name).toBe(
      'HH-a “Javelin”',
    )
  })

  it('finds a class by its name, initials or nickname, without a best match', () => {
    for (const q of ['logi', 'ht', 'luv', 'jeep', 'half track']) {
      expect(searchVehicles(index, q, null).best, q).toBeNull()
    }
    expect(names('truck')).toEqual(
      expect.arrayContaining(['R-1 Hauler', 'R-5 “Atlas” Hauler']),
    )
    expect(names('ht')).toEqual(
      expect.arrayContaining(['HH-a “Javelin”', 'HH-b “Hoplite”']),
    )
    expect(names('luv')).toContain('UV-05a “Argonaut”')
    expect(names('jeep')).toContain('UV-05a “Argonaut”')
  })

  it('filters by category and combines with the query', () => {
    const r = searchVehicles(index, '', 'Tanks')
    expect(r.count).toBeGreaterThan(0)
    expect(r.groups.every((g) => g.category === 'Tanks')).toBe(true)
    expect(searchVehicles(index, 'hauler', 'Naval').count).toBe(0)
  })
})
