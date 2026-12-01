// Training inputs for the road segmenter (train.py), from our own data only: the region
// art and our own tracer. No LogiWaze input anywhere in this file.
//
//   npx tsx scripts/roadseg/export.ts
//
// For each region, in .data-cache/roadseg/data/<ApiName>/: art.png (RGBA), traced.png
// (default tracer) and strict.png (a high-precision tracer pass) as 1 px centre lines, and
// weak.png (any road evidence at all, never used as a negative label).
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import {
  DEFAULT_JOIN,
  DEFAULT_TRACE,
  roadMask,
} from '../../src/shared/planner/road-trace'
import { artRoads, loadRegionImage, traceRegions } from '../road-sources'
import type { RawRoads } from '../../src/shared/planner/road-graph'

const OUT = '.data-cache/roadseg/data'
const loose = await traceRegions(DEFAULT_TRACE)
const looseRaw = artRoads(loose, DEFAULT_JOIN).raw
const strict = await traceRegions({
  ...DEFAULT_TRACE,
  minContrast: 34,
  lineLength: 14,
  weakLength: 0,
})
const strictRaw = artRoads(strict, { ...DEFAULT_JOIN, minNetwork: 800 }).raw

function raster(g: RawRoads, left: number, top: number, w: number, h: number) {
  const m = new Uint8Array(w * h)
  for (let e = 0; e < g.edgesA.length; e++) {
    const ax = g.xs[g.edgesA[e]] - left
    const ay = g.ys[g.edgesA[e]] - top
    const bx = g.xs[g.edgesB[e]] - left
    const by = g.ys[g.edgesB[e]] - top
    if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > w) continue
    if (Math.max(ay, by) < 0 || Math.min(ay, by) > h) continue
    const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2)
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps
      const x = Math.floor(ax + (bx - ax) * t)
      const y = Math.floor(ay + (by - ay) * t)
      if (x < 0 || y < 0 || x >= w || y >= h) continue
      m[y * w + x] = 255
    }
  }
  return m
}

for (const { region, left, top } of loose.regions) {
  const dir = path.join(OUT, region.apiName)
  await mkdir(dir, { recursive: true })
  const img = await loadRegionImage(region)
  const { width: w, height: h } = img
  await sharp(img.data, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toFile(path.join(dir, 'art.png'))
  // Any road evidence at all, however weak: never used as a negative label.
  const weak = roadMask(img, {
    ...DEFAULT_TRACE,
    minContrast: 14,
    lineLength: 6,
    weakLength: 0,
  })
  await sharp(
    weak.map((v) => (v ? 255 : 0)),
    {
      raw: { width: w, height: h, channels: 1 },
    },
  )
    .png()
    .toFile(path.join(dir, 'weak.png'))
  for (const [name, g] of [
    ['traced', looseRaw],
    ['strict', strictRaw],
  ] as const) {
    await sharp(raster(g, left, top, w, h), {
      raw: { width: w, height: h, channels: 1 },
    })
      .png()
      .toFile(path.join(dir, `${name}.png`))
  }
}
console.log(
  `wrote ${loose.regions.length} regions: loose ${looseRaw.edgesA.length} edges, strict ${strictRaw.edgesA.length} edges`,
)
