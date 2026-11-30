// Builds the sea graph ships route over, from the committed region art
// (public/map/regions, CC BY-NC 4.0 via clapfoot/warapi): water pixels are blue-grey,
// land is tan. The result is a coarse grid, so it is an ESTIMATE of navigable water:
// shallows, reefs and ship draught are not modelled.
//
//   npx tsx scripts/build-sea.ts
//
// Output: public/map/sea.bin (same format as roads.bin; not private, no road data in it).

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { REGION_H, REGION_W, regionBounds } from '../src/shared/hex-layout'
import { REGIONS } from '../src/shared/regions'
import { ROADS_MAGIC, ROADS_VERSION } from '../src/shared/planner/road-graph'
import {
  SEA_CELL,
  buildSeaRaw,
  isWaterPixel,
} from '../src/shared/planner/sea-grid'

/** World units per cell: ~51 m, wide enough to keep the graph small. */
const CELL = SEA_CELL
/** A cell must be almost all water; this keeps ships off the coastline. */
const MIN_WATER = 0.97
const OUT = 'public/map/sea.bin'

const bounds = REGIONS.map((r) => regionBounds(r))
const originX = Math.min(...bounds.map((b) => b[0]))
const originY = Math.min(...bounds.map((b) => b[1]))
const width = Math.ceil(Math.max(...bounds.map((b) => b[2])) - originX)
const height = Math.ceil(Math.max(...bounds.map((b) => b[3])) - originY)
const water = new Uint8Array(width * height)
const covered = new Uint8Array(width * height)

for (const region of REGIONS) {
  const { data, info } = await sharp(
    path.join('public/map/regions', `${region.apiName}.webp`),
  )
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.width !== REGION_W || info.height !== REGION_H) {
    throw new Error(`${region.apiName}: unexpected image size`)
  }
  const [left, top] = regionBounds(region)
  const ox = Math.round(left - originX)
  const oy = Math.round(top - originY)
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4
      // Outside the hex the art is transparent; a neighbouring region may cover it.
      if (data[i + 3] < 255) continue
      const w = (oy + y) * width + ox + x
      covered[w] = 1
      water[w] = isWaterPixel(data[i], data[i + 1], data[i + 2]) ? 1 : 0
    }
  }
}

const raw = buildSeaRaw(
  { width, height, originX, originY, water, covered },
  { cell: CELL, minWater: MIN_WATER },
)
console.log(`sea vertices: ${raw.xs.length}, edges: ${raw.edgesA.length}`)
if (raw.xs.length < 1000) {
  throw new Error(
    'almost no water found: the water colour test is probably wrong',
  )
}

const buf = Buffer.alloc(16 + raw.xs.length * 8 + raw.edgesA.length * 10)
let o = 0
buf.writeUInt32LE(ROADS_MAGIC, o)
buf.writeUInt32LE(ROADS_VERSION, (o += 4))
buf.writeUInt32LE(raw.xs.length, (o += 4))
buf.writeUInt32LE(raw.edgesA.length, (o += 4))
o += 4
for (let i = 0; i < raw.xs.length; i++) {
  buf.writeFloatLE(raw.xs[i], o)
  buf.writeFloatLE(raw.ys[i], o + 4)
  o += 8
}
for (let i = 0; i < raw.edgesA.length; i++) {
  buf.writeUInt32LE(raw.edgesA[i], o)
  buf.writeUInt32LE(raw.edgesB[i], o + 4)
  o += 8
}
for (const tier of raw.tiers) buf.writeUInt8(tier, o++)
// Version 2: one flags byte per edge follows; sea edges have none (already zero).

await mkdir(path.dirname(OUT), { recursive: true })
await writeFile(OUT, buf)
console.log(`wrote ${OUT} (${(buf.length / 1024).toFixed(0)} KB)`)
