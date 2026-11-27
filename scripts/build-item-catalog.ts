// Slims the xurxogr/foxhole-stockpiles item catalog (MIT) down to what stockpile import
// needs: code name, English display name, category and localized display names.
//
//   npx tsx scripts/build-item-catalog.ts
//
// Output: src/shared/data/item-names.json

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { ItemNameRow } from '../src/shared/stockpile/types'

const URL_ =
  'https://raw.githubusercontent.com/xurxogr/foxhole-stockpiles/HEAD/data/catalog.json'
const CACHE = '.data-cache/item-catalog.json'

if (!existsSync(CACHE)) {
  const res = await fetch(URL_, {
    headers: { 'User-Agent': 'catalog-build-script' },
  })
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`)
  await mkdir('.data-cache', { recursive: true })
  await writeFile(CACHE, new Uint8Array(await res.arrayBuffer()))
}

interface Entry {
  CodeName?: string
  DisplayName?: string
  DisplayNameLocales?: Record<string, string>
  ItemCategory?: string
  VehicleProfileType?: string
}

const entries = JSON.parse(await readFile(CACHE, 'utf8')) as Array<Entry>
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
  })
}

await mkdir('src/shared/data', { recursive: true })
await writeFile('src/shared/data/item-names.json', `${JSON.stringify(rows)}\n`)
console.log(`items: ${rows.length}; languages: ${[...langs].sort().join(', ')}`)
