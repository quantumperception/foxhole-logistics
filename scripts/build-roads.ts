// Converts LogiWaze's road source into this app's compact road graph.
//
//   npx tsx scripts/build-roads.ts
//
// PRIVATE LOCAL USE ONLY. LogiWaze (github.com/NoUDerp/LogiWaze) publishes no licence, so
// both the downloaded source (.data-cache/) and the output (public/map/roads.bin) are
// gitignored and must not be committed or deployed publicly without the author's
// permission. See docs/adr/0001-data-sources-and-licensing.md.
//
// Output layout (little endian):
//   u32 magic 'FXRD', u32 version, u32 vertexCount, u32 edgeCount
//   f32 x, f32 y            per vertex  (world units, y down; see src/shared/hex-layout.ts)
//   u32 a, u32 b            per edge
//   u8 tier                 per edge    (1 = mud, 2 = dirt, 3 = paved)

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import {
  REGION_H,
  REGION_W,
  insideHex,
  toRegion,
} from '../src/shared/hex-layout'
import { regionDef } from '../src/shared/regions'
import { ROADS_MAGIC, ROADS_VERSION } from '../src/shared/planner/road-graph'

const SOURCE_URL =
  'https://raw.githubusercontent.com/NoUDerp/LogiWaze/master/road_source.geojson'
const CACHE = '.data-cache/road_source.geojson'
const OUT = 'public/map/roads.bin'

// LogiWaze stores roads in a fake Web Mercator; scaling by 128 / 20037500 gives its world
// units, where a region hex is 25.6 wide, y grows upward and DeadLands is at the origin.
const MERC_TO_LW = 128 / 20037500
const LW_HEX_W = 25.6
const LW_HEX_H = (LW_HEX_W * Math.sqrt(3)) / 2

interface Feature {
  properties: { region?: string; tier?: number } | null
  geometry:
    | { type: 'LineString'; coordinates: Array<[number, number]> }
    | { type: 'MultiLineString'; coordinates: Array<Array<[number, number]>> }
    | null
}

if (!existsSync(CACHE)) {
  const res = await fetch(SOURCE_URL, {
    headers: { 'User-Agent': 'road-build-script' },
  })
  if (!res.ok) throw new Error(`road source: HTTP ${res.status}`)
  await mkdir('.data-cache', { recursive: true })
  await writeFile(CACHE, new Uint8Array(await res.arrayBuffer()))
}
const source = JSON.parse(await readFile(CACHE, 'utf8')) as {
  features: Array<Feature>
}

/** Same tier mapping LogiWaze applies: raw 0..4 -> 1 (mud), 2 (dirt), 3 (paved). */
const finalTier = (raw: number | undefined): number => {
  const clamped = Math.min(3, Math.max(1, raw ?? 1))
  return 3 - clamped + 1
}

const xs: Array<number> = []
const ys: Array<number> = []
const index = new Map<string, number>()
const edgeKeys = new Set<string>()
const edgesA: Array<number> = []
const edgesB: Array<number> = []
const tiers: Array<number> = []
let tagged = 0
let taggedInside = 0

function vertex(merc: [number, number], region: string | undefined): number {
  // Round in LogiWaze units the way it does, so junctions shared by two roads merge.
  const lx = Math.round(merc[0] * MERC_TO_LW * 1000) / 1000
  const ly = Math.round(merc[1] * MERC_TO_LW * 1000) / 1000
  const key = `${lx},${ly}`
  let id = index.get(key)
  if (id === undefined) {
    id = xs.length
    index.set(key, id)
    xs.push((lx / LW_HEX_W) * REGION_W)
    ys.push((-ly / LW_HEX_H) * REGION_H)
    const def = region ? regionDef(region) : undefined
    if (def) {
      tagged++
      const local = toRegion(def, { x: xs[id], y: ys[id] })
      // Border vertices sit on the hex edge; allow a little slack.
      const grow = (v: number) => 0.5 + (v - 0.5) * 0.985
      if (insideHex(grow(local.x), grow(local.y))) taggedInside++
    }
  }
  return id
}

for (const f of source.features) {
  if (!f.geometry) continue
  const lines =
    f.geometry.type === 'LineString'
      ? [f.geometry.coordinates]
      : f.geometry.coordinates
  const tier = finalTier(f.properties?.tier)
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = vertex(line[i - 1], f.properties?.region)
      const b = vertex(line[i], f.properties?.region)
      if (a === b) continue
      const key = a < b ? `${a}-${b}` : `${b}-${a}`
      if (edgeKeys.has(key)) continue
      edgeKeys.add(key)
      edgesA.push(a)
      edgesB.push(b)
      tiers.push(tier)
    }
  }
}

const share = tagged === 0 ? 0 : taggedInside / tagged
console.log(
  `vertices: ${xs.length}, edges: ${edgesA.length}, inside own region: ${(share * 100).toFixed(2)}%`,
)
if (share < 0.97) {
  // A wrong transform would silently put every road in the wrong place.
  throw new Error('road coordinates do not line up with the region layout')
}

const buf = Buffer.alloc(16 + xs.length * 8 + edgesA.length * 9)
let o = 0
buf.writeUInt32LE(ROADS_MAGIC, o)
buf.writeUInt32LE(ROADS_VERSION, (o += 4))
buf.writeUInt32LE(xs.length, (o += 4))
buf.writeUInt32LE(edgesA.length, (o += 4))
o += 4
for (let i = 0; i < xs.length; i++) {
  buf.writeFloatLE(xs[i], o)
  buf.writeFloatLE(ys[i], o + 4)
  o += 8
}
for (let i = 0; i < edgesA.length; i++) {
  buf.writeUInt32LE(edgesA[i], o)
  buf.writeUInt32LE(edgesB[i], o + 4)
  o += 8
}
for (const tier of tiers) buf.writeUInt8(tier, o++)

await mkdir('public/map', { recursive: true })
await writeFile(OUT, buf)
console.log(`wrote ${OUT} (${(buf.length / 1024).toFixed(0)} KB)`)
