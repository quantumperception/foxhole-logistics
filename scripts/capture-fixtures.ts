// Captures live War API responses as test fixtures.
//
//   npx tsx scripts/capture-fixtures.ts
//
// Writes tests/fixtures/warapi/{maps,war,dynamic,static}.json. dynamic.json and
// static.json map each region name to its raw response body.

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const BASE =
  process.env.WARAPI_BASE_URL ??
  'https://war-service-live.foxholeservices.com/api'
const OUT = 'tests/fixtures/warapi'

async function get(pathname: string): Promise<unknown> {
  const res = await fetch(`${BASE}${pathname}`, {
    headers: { 'User-Agent': 'foxhole-map-client' },
  })
  if (!res.ok) throw new Error(`${pathname}: HTTP ${res.status}`)
  return res.json()
}

async function inBatches<T>(
  items: Array<string>,
  size: number,
  fn: (item: string) => Promise<T>,
): Promise<Record<string, T>> {
  const out: Record<string, T> = {}
  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size)
    const results = await Promise.all(batch.map(fn))
    batch.forEach((name, j) => (out[name] = results[j]))
  }
  return out
}

const maps = (await get('/worldconquest/maps')) as Array<string>
const war = await get('/worldconquest/war')
const dynamic = await inBatches(maps, 6, (m) =>
  get(`/worldconquest/maps/${m}/dynamic/public`),
)
const statics = await inBatches(maps, 6, (m) =>
  get(`/worldconquest/maps/${m}/static`),
)

await mkdir(OUT, { recursive: true })
const write = (name: string, data: unknown) =>
  writeFile(path.join(OUT, name), `${JSON.stringify(data)}\n`)
await write('maps.json', maps)
await write('war.json', war)
await write('dynamic.json', dynamic)
await write('static.json', statics)
console.log(`captured ${maps.length} regions into ${OUT}`)
