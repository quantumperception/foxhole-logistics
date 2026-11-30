// Snapshots recipe and vehicle data from the Foxhole community wiki's Cargo tables
// (https://foxhole.wiki.gg, CC BY-NC-SA 4.0) into src/shared/data/recipes.json.
// The derived file is shared under the same licence. Re-run after game updates:
//
//   npx tsx scripts/build-recipes.ts

import { mkdir, writeFile } from 'node:fs/promises'
import type {
  RecipeData,
  RecipeFaction,
  RecipeRow,
  ShippableSize,
  VehicleRow,
} from '../src/shared/planner/recipe-types'

const API = 'https://foxhole.wiki.gg/api.php'
const HEADERS = { 'User-Agent': 'recipe-build-script' }
const OUT_DIR = 'src/shared/data'

async function cargo(
  table: string,
  fields: Array<string>,
): Promise<Array<Record<string, string>>> {
  const rows: Array<Record<string, string>> = []
  for (let offset = 0; ; offset += 500) {
    const url = new URL(API)
    url.search = new URLSearchParams({
      action: 'cargoquery',
      format: 'json',
      tables: table,
      fields: fields.join(','),
      limit: '500',
      offset: String(offset),
    }).toString()
    const res = await fetch(url, { headers: HEADERS })
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status}`)
    const body = (await res.json()) as {
      error?: { info: string }
      cargoquery?: Array<{ title: Record<string, string> }>
    }
    if (body.error) throw new Error(`${table}: ${body.error.info}`)
    const page = (body.cargoquery ?? []).map((r) => r.title)
    rows.push(...page)
    if (page.length < 500) return rows
  }
}

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const faction = (s: string | undefined): RecipeFaction => {
  const v = (s ?? '').toLowerCase()
  if (v.startsWith('col')) return 'COLONIALS'
  if (v.startsWith('war')) return 'WARDENS'
  return 'BOTH'
}

const SHIPPABLE_SIZES: ReadonlyArray<ShippableSize> = [
  'Medium',
  'Large',
  'Extra Large',
  'Unpackageable',
]

const shippableSize = (s: string | undefined): ShippableSize | null =>
  SHIPPABLE_SIZES.find((size) => size === s?.trim()) ?? null

const INPUTS = [1, 2, 3, 4, 5, 6]

const production = await cargo('Production', [
  'Source',
  'ProductionCategory',
  ...INPUTS.flatMap((i) => [`InputItem${i}`, `InputItem${i}Amount`]),
  'InputVehicle',
  'InputPower',
  'Output',
  'OutputAmount',
  'SecondaryOutput',
  'SecondaryOutputAmount',
  'IsCrateOutput',
  'CrateCapacity',
  'ProductionType',
  'ProductionTime',
  'Faction',
  'IsMPFable',
  'RecipeRank',
])

const recipes: Array<RecipeRow> = []
for (const r of production) {
  if (!r.Source || !r.Output) continue
  const inputs = INPUTS.flatMap((i) => {
    const item = r[`InputItem${i}`]
    const qty = num(r[`InputItem${i}Amount`])
    return item && qty ? [{ item, qty }] : []
  })
  const category =
    r.ProductionCategory && r.ProductionCategory !== 'None'
      ? r.ProductionCategory
      : null
  const secondaryQty = num(r.SecondaryOutputAmount)
  recipes.push({
    source: r.Source,
    category,
    inputs,
    inputVehicle: r.InputVehicle || null,
    power: num(r.InputPower),
    output: r.Output,
    outputQty: num(r.OutputAmount) ?? 1,
    secondary:
      r.SecondaryOutput && secondaryQty
        ? { item: r.SecondaryOutput, qty: secondaryQty }
        : null,
    crate: r.IsCrateOutput === '1',
    crateCapacity: num(r.CrateCapacity),
    hammer: r.ProductionType === 'Hammer',
    timeSec: num(r.ProductionTime),
    faction: faction(r.Faction),
    mpfable: r.IsMPFable === '1',
    rank: num(r.RecipeRank) ?? 1,
  })
}

const vehicleRows = await cargo('vehicles', [
  'name',
  'codename',
  'type',
  'faction',
  'speed',
  'offspeed',
  'slots',
  // Cargo turns underscores in result keys into spaces, so alias those fields.
  'crate_amount=crateAmount',
  'TechID',
  'build_location=buildLocation',
  'shippable_size=shippableSize',
  'version',
])

const vehicles: Array<VehicleRow> = []
for (const v of vehicleRows) {
  if (!v.name) continue
  vehicles.push({
    name: v.name,
    codename: v.codename || null,
    type: v.type || null,
    faction: faction(v.faction),
    speed: num(v.speed),
    offSpeed: num(v.offspeed),
    slots: num(v.slots),
    crateAmount: num(v.crateAmount),
    techId: v.TechID || null,
    buildLocation: v.buildLocation || null,
    shippableSize: shippableSize(v.shippableSize),
  })
}

const versions = [...new Set(vehicleRows.map((v) => v.version).filter(Boolean))]
const data: RecipeData = {
  source: 'https://foxhole.wiki.gg (Cargo tables Production, vehicles)',
  licence: 'CC BY-NC-SA 4.0',
  // Only numeric versions count; the table also holds labels such as "special".
  gameVersion:
    versions
      .filter((v) => /^d+(.d+)*$/.test(v))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .at(-1) ?? null,
  fetchedAt: new Date().toISOString(),
  recipes,
  vehicles,
}

await mkdir(OUT_DIR, { recursive: true })
await writeFile(`${OUT_DIR}/recipes.json`, `${JSON.stringify(data)}\n`)
console.log(
  `recipes: ${recipes.length}, vehicles: ${vehicles.length}, game version: ${data.gameVersion}`,
)
console.log(
  `factions seen: ${[...new Set(production.map((r) => r.Faction))].join(', ')}`,
)
