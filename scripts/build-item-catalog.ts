// Builds the item catalog used by stockpile import and the planner's item picker.
//
//   npx tsx scripts/build-item-catalog.ts
//
// Names, categories and descriptions: xurxogr/foxhole-stockpiles data/catalog.json (MIT).
// Icons: GICodeWarrior/fir foxhole/<version>/icons (code MIT; the icons are Siege Camp
// game assets that FIR makes available under fair use only). See
// docs/adr/0001-data-sources-and-licensing.md before publishing them anywhere.
//
// Outputs:
//   src/shared/data/item-names.json        one row per item, with its atlas cell
//   src/shared/data/item-icon-atlas.json   atlas layout
//   public/items/atlas.webp                the icons, packed in a grid

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { OverlayOptions } from 'sharp'
import type { ItemIconAtlas, ItemNameRow } from '../src/shared/stockpile/types'

const CATALOG_URL =
  'https://raw.githubusercontent.com/xurxogr/foxhole-stockpiles/HEAD/data/catalog.json'
const CATALOG_CACHE = '.data-cache/item-catalog.json'
// Pinned so a rebuild is reproducible. FIR's newest icon set is for Update 63.
const FIR_COMMIT = '4d79d09eca5008b452ce1b7ee4cf5469ae79901f'
const ICON_URL = `https://raw.githubusercontent.com/GICodeWarrior/fir/${FIR_COMMIT}/foxhole/airborne-63/icons`
const ICON_CACHE = '.data-cache/fir-icons'
const HEADERS = { 'User-Agent': 'catalog-build-script' }
const CELL = 64
const COLS = 20

if (!existsSync(CATALOG_CACHE)) {
  const res = await fetch(CATALOG_URL, { headers: HEADERS })
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`)
  await mkdir('.data-cache', { recursive: true })
  await writeFile(CATALOG_CACHE, new Uint8Array(await res.arrayBuffer()))
}

interface Entry {
  CodeName?: string
  DisplayName?: string
  DisplayNameLocales?: Record<string, string>
  ItemCategory?: string
  Description?: string
}

/** Icon bytes for a code name, or null when FIR has none (items newer than its set). */
async function icon(code: string): Promise<Buffer | null> {
  const cached = `${ICON_CACHE}/${code}.png`
  const missing = `${ICON_CACHE}/${code}.missing`
  if (existsSync(cached)) return readFile(cached)
  if (existsSync(missing)) return null
  const res = await fetch(`${ICON_URL}/${encodeURIComponent(code)}.png`, {
    headers: HEADERS,
  })
  await mkdir(ICON_CACHE, { recursive: true })
  if (res.status === 404) {
    await writeFile(missing, '')
    return null
  }
  if (!res.ok) throw new Error(`icon ${code}: HTTP ${res.status}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  await writeFile(cached, bytes)
  return bytes
}

const entries = JSON.parse(
  await readFile(CATALOG_CACHE, 'utf8'),
) as Array<Entry>
const rows: Array<ItemNameRow> = []
const langs = new Set<string>()
for (const e of entries) {
  if (!e.CodeName || !e.DisplayName) continue
  const locales: Record<string, string> = {}
  for (const [lang, name] of Object.entries(e.DisplayNameLocales ?? {})) {
    langs.add(lang)
    // Only keep names that differ from English; the rest resolve through the English name.
    if (lang !== 'en' && name && name !== e.DisplayName) locales[lang] = name
  }
  rows.push({
    code: e.CodeName,
    name: e.DisplayName,
    category: (e.ItemCategory ?? '').replace(/^EItemCategory::/, '') || null,
    locales,
    description: e.Description?.trim() || null,
    icon: null,
  })
}

// Fetch icons a few at a time, then pack the ones that exist into a grid.
const composites: Array<OverlayOptions> = []
let cells = 0
for (let i = 0; i < rows.length; i += 8) {
  const batch = rows.slice(i, i + 8)
  const images = await Promise.all(batch.map((r) => icon(r.code)))
  for (let j = 0; j < batch.length; j++) {
    const bytes = images[j]
    if (!bytes) continue
    const input = await sharp(bytes)
      .resize(CELL, CELL, { fit: 'contain', background: '#00000000' })
      .ensureAlpha()
      .png()
      .toBuffer()
    batch[j].icon = cells
    composites.push({
      input,
      left: (cells % COLS) * CELL,
      top: Math.floor(cells / COLS) * CELL,
    })
    cells++
  }
}

const atlas: ItemIconAtlas = {
  cell: CELL,
  cols: COLS,
  rows: Math.max(1, Math.ceil(cells / COLS)),
  count: cells,
}
await mkdir('public/items', { recursive: true })
await sharp({
  create: {
    width: atlas.cols * CELL,
    height: atlas.rows * CELL,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite(composites)
  .webp({ quality: 88 })
  .toFile('public/items/atlas.webp')

await mkdir('src/shared/data', { recursive: true })
await writeFile('src/shared/data/item-names.json', `${JSON.stringify(rows)}\n`)
await writeFile(
  'src/shared/data/item-icon-atlas.json',
  `${JSON.stringify(atlas)}\n`,
)
console.log(
  `items: ${rows.length}; icons: ${cells} (${rows.length - cells} without); languages: ${[...langs].sort().join(', ')}`,
)
