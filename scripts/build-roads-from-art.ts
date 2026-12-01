// Builds the road graph trucks route over by tracing the committed region art
// (public/map/regions, CC BY-NC 4.0 via clapfoot/warapi). The pure steps live in
// src/shared/planner/road-trace.ts. The result is an ESTIMATE: every edge is dirt (tier 2),
// gaps up to ~40 m between facing road ends are bridged blind, and longer ones only where
// the art draws a bridge deck over water. scripts/compare-roads.ts measures it locally.
//
//   npx tsx scripts/build-roads-from-art.ts [--debug] [--masks <dir>] [--out <file>]
//
// --masks traces per-region road masks (<ApiName>.png, road >= 128) instead of the
// colour-contrast mask, e.g. the output of a segmentation model.
//
// --debug writes one PNG per region to .data-cache/road-debug/: traced roads in red,
// bridges (road with water on both sides) in blue, dead ends in yellow, and the LogiWaze reference in green when
// .data-cache/logiwaze-roads.bin exists (local only, see build-logiwaze-reference.ts).
//
// Output layout of public/map/roads.bin (little endian):
//   u32 magic 'FXRD', u32 version, u32 vertexCount, u32 edgeCount
//   f32 x, f32 y            per vertex  (world units, y down; see src/shared/hex-layout.ts)
//   u32 a, u32 b            per edge
//   u8 tier                 per edge    (1 = mud, 2 = dirt, 3 = paved)
//   u8 flags                per edge    (version 2; bit 0 = bridge)

import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { DEFAULT_JOIN, DEFAULT_TRACE } from '../src/shared/planner/road-trace'
import {
  artRoads,
  fixtureBases,
  loadRegionImage,
  readRoads,
  traceRegions,
  writeRoads,
} from './road-sources'
import { EDGE_BRIDGE } from '../src/shared/planner/road-graph'
import type { RawRoads } from '../src/shared/planner/road-graph'

const maskArg = process.argv.indexOf('--masks')
const outArg = process.argv.indexOf('--out')
const OUT = outArg === -1 ? 'public/map/roads.bin' : process.argv[outArg + 1]
const DEBUG_DIR =
  maskArg === -1 ? '.data-cache/road-debug' : '.data-cache/road-debug-masks'
const REFERENCE = '.data-cache/logiwaze-roads.bin'
/** Road ends this close (px, ~210 m) to a town base are joined across its square. */
const SQUARE_RADIUS = 100

const t0 = performance.now()
// Model masks: small specks are noise, not road pieces to join, so drop more of them.
const trace =
  maskArg === -1 ? DEFAULT_TRACE : { ...DEFAULT_TRACE, minArea: 120 }
const traced = await traceRegions(
  trace,
  undefined,
  maskArg === -1 ? undefined : process.argv[maskArg + 1],
)
const { regions } = traced
// Model masks hold few false roads, so small isolated networks (island roads) are kept,
// and road ends at a town square are joined across it.
const join =
  maskArg === -1
    ? DEFAULT_JOIN
    : { ...DEFAULT_JOIN, minNetwork: 150, squareRadius: SQUARE_RADIUS }
const hubs = fixtureBases().map((b): [number, number] => [b.wx, b.wy])
const { raw } = artRoads(traced, join, undefined, hubs)
console.log(
  `traced ${regions.length} regions in ${Math.round(performance.now() - t0)} ms: ${raw.xs.length} vertices, ${raw.edgesA.length} edges`,
)
if (raw.edgesA.length < 10000) {
  throw new Error('almost no roads found: the road mask is probably wrong')
}
const bridgeEdges = raw.flags?.filter((f) => f & EDGE_BRIDGE).length ?? 0
console.log(`bridge edges: ${bridgeEdges}`)
await writeRoads(OUT, raw)
console.log(`wrote ${OUT}`)

if (process.argv.includes('--debug')) {
  await mkdir(DEBUG_DIR, { recursive: true })
  const reference = existsSync(REFERENCE) ? await readRoads(REFERENCE) : null
  for (const { region, left, top } of regions) {
    const img = await loadRegionImage(region)
    const { width: w, height: h, data } = img
    // Fade the art so the overlay stands out; blank out what lies outside the hex.
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        data[i + c] = data[i + 3] < 255 ? 255 : 128 + data[i + c] / 2
      }
      data[i + 3] = 255
    }
    const line = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      rgb: [number, number, number],
    ) => {
      const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))
      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 0 : s / steps
        const x = Math.floor(x0 + (x1 - x0) * t)
        const y = Math.floor(y0 + (y1 - y0) * t)
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        data.set(rgb, (y * w + x) * 4)
      }
    }
    const draw = (
      g: RawRoads,
      colour: (e: number) => [number, number, number],
    ) => {
      for (let e = 0; e < g.edgesA.length; e++) {
        const a = g.edgesA[e]
        const b = g.edgesB[e]
        const ax = g.xs[a] - left
        const ay = g.ys[a] - top
        const bx = g.xs[b] - left
        const by = g.ys[b] - top
        if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > w) continue
        if (Math.max(ay, by) < 0 || Math.min(ay, by) > h) continue
        line(ax, ay, bx, by, colour(e))
      }
    }
    if (reference) draw(reference, () => [0, 170, 0])
    draw(raw, (e) =>
      (raw.flags?.[e] ?? 0) & EDGE_BRIDGE ? [0, 60, 255] : [220, 0, 0],
    )
    const degree = new Uint32Array(raw.xs.length)
    for (let e = 0; e < raw.edgesA.length; e++) {
      degree[raw.edgesA[e]]++
      degree[raw.edgesB[e]]++
    }
    for (let v = 0; v < raw.xs.length; v++) {
      if (degree[v] !== 1) continue
      const x = Math.round(raw.xs[v] - left)
      const y = Math.round(raw.ys[v] - top)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue
          data.set([255, 200, 0], ((y + dy) * w + x + dx) * 4)
        }
      }
    }
    await sharp(data, { raw: { width: w, height: h, channels: 4 } })
      .png()
      .toFile(path.join(DEBUG_DIR, `${region.apiName}.png`))
  }
  console.log(`wrote overlays to ${DEBUG_DIR}/`)
}
