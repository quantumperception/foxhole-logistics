// Shared loaders for the road build and comparison scripts. No side effects on import.
//
// - artRoads: the published road graph, traced from the committed region art
//   (public/map/regions, CC BY-NC 4.0 via clapfoot/warapi), or from the road masks our
//   segmentation model drew from it (MASK_DIR, see scripts/roadseg/README.md).
// - logiwazeRoads: LogiWaze's road data (github.com/NoUDerp/LogiWaze), which has NO
//   licence. LOCAL REFERENCE ONLY: it is downloaded into .data-cache/ (gitignored) and used
//   to measure the traced graph. Never write it to public/ or load it in the app.

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import {
  REGION_H,
  REGION_W,
  insideHex,
  regionBounds,
  toRegion,
} from '../src/shared/hex-layout'
import { REGIONS, regionDef } from '../src/shared/regions'
import {
  ROADS_MAGIC,
  ROADS_VERSION,
  parseRoads,
} from '../src/shared/planner/road-graph'
import {
  DEFAULT_JOIN,
  DEFAULT_TRACE,
  assembleRoads,
  encodeRoads,
  traceRegion,
} from '../src/shared/planner/road-trace'
import { isWaterPixel } from '../src/shared/planner/sea-grid'
import { buildSnapshot, toLabels } from '../src/shared/build-snapshot'
import { flattenSnapshot } from '../src/shared/map-model'
import type { MapStructure } from '../src/shared/map-model'
import type { WarApiMapData, WarApiWar } from '../src/shared/warapi-types'
import type { RegionDef } from '../src/shared/regions'
import type { RawRoads } from '../src/shared/planner/road-graph'
import type {
  JoinOptions,
  PlacedGraph,
  PolyEdge,
  RgbaImage,
  TraceOptions,
  TracedRoads,
  WaterLookup,
} from '../src/shared/planner/road-trace'

/** The road masks the published graph is traced from: one 1-bit PNG per region. */
export const MASK_DIR = 'scripts/roadseg/masks'
/** Tracing model masks: small specks are noise, not road pieces to join. */
export const MASK_TRACE: TraceOptions = { ...DEFAULT_TRACE, minArea: 120 }
/**
 * Joining model masks: they hold few false roads, so small isolated networks (island
 * roads) are kept, and road ends within ~210 m of a town base are joined across its
 * square.
 */
export const MASK_JOIN: JoinOptions = {
  ...DEFAULT_JOIN,
  minNetwork: 150,
  squareRadius: 100,
}

export async function loadRegionImage(region: RegionDef): Promise<RgbaImage> {
  const { data, info } = await sharp(
    path.join('public/map/regions', `${region.apiName}.webp`),
  )
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.width !== REGION_W || info.height !== REGION_H) {
    throw new Error(`${region.apiName}: unexpected image size`)
  }
  return { width: info.width, height: info.height, data }
}

/** A grayscale road mask the size of the region art, as 0/1. */
async function loadMask(dir: string, region: RegionDef): Promise<Uint8Array> {
  const { data, info } = await sharp(path.join(dir, `${region.apiName}.png`))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.width !== REGION_W || info.height !== REGION_H) {
    throw new Error(`${region.apiName}: unexpected mask size`)
  }
  const mask = new Uint8Array(info.width * info.height)
  for (let i = 0; i < mask.length; i++)
    mask[i] = data[i * info.channels] >= 128 ? 1 : 0
  return mask
}

export interface PlacedRegion extends PlacedGraph {
  region: RegionDef
}

export interface TracedRegions {
  regions: Array<PlacedRegion>
  /** Land or water at a world point, from the same art, for drawn-bridge checks. */
  water: WaterLookup
}

/** Traces every region separately, in region-pixel coordinates. */
export async function traceRegions(
  opts: TraceOptions,
  log: (msg: string) => void = () => {},
  /** Folder of per-region road masks (`<ApiName>.png`, road >= 128) to trace instead. */
  maskDir?: string,
): Promise<TracedRegions> {
  const bounds = REGIONS.map((r) => regionBounds(r))
  const originX = Math.floor(Math.min(...bounds.map((b) => b[0])))
  const originY = Math.floor(Math.min(...bounds.map((b) => b[1])))
  const width = Math.ceil(Math.max(...bounds.map((b) => b[2]))) - originX
  const height = Math.ceil(Math.max(...bounds.map((b) => b[3]))) - originY
  const world = new Uint8Array(width * height)
  const regions: Array<PlacedRegion> = []
  for (const region of REGIONS) {
    const t = performance.now()
    const img = await loadRegionImage(region)
    const graph = traceRegion(
      img,
      opts,
      maskDir ? await loadMask(maskDir, region) : undefined,
    )
    const [left, top] = regionBounds(region)
    regions.push({ region, graph, left, top })
    const ox = Math.round(left) - originX
    const oy = Math.round(top) - originY
    const { data } = img
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4
        if (data[i + 3] < 255) continue
        const wet = isWaterPixel(data[i], data[i + 1], data[i + 2])
        world[(oy + y) * width + ox + x] = wet ? 2 : 1
      }
    }
    log(
      `${region.apiName}: ${graph.edges.length} edges (${Math.round(performance.now() - t)} ms)`,
    )
  }
  const water: WaterLookup = (x, y) => {
    const px = Math.floor(x) - originX
    const py = Math.floor(y) - originY
    if (px < 0 || py < 0 || px >= width || py >= height) return 0
    return world[py * width + px]
  }
  return { regions, water }
}

export function artRoads(
  traced: TracedRegions,
  join: JoinOptions,
  tierOf?: (e: PolyEdge) => number,
  /** Town hubs (world points) whose squares road ends are joined across. */
  hubs: Array<[number, number]> = [],
): TracedRoads {
  return assembleRoads(traced.regions, join, traced.water, tierOf, hubs)
}

/**
 * Bases (town bases, relic bases, keeps) from the captured War API fixtures. Their positions
 * are fixed map data, so a capture is enough to find the town squares.
 */
export function fixtureBases(): Array<MapStructure> {
  const json = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T
  const maps = json<Array<string>>('tests/fixtures/warapi/maps.json')
  const dynamic = json<Record<string, WarApiMapData>>(
    'tests/fixtures/warapi/dynamic.json',
  )
  const statics = json<Record<string, WarApiMapData>>(
    'tests/fixtures/warapi/static.json',
  )
  const snapshot = buildSnapshot({
    shard: 'able',
    now: 0,
    war: json<WarApiWar>('tests/fixtures/warapi/war.json'),
    regions: maps.map((name) => ({
      name,
      dynamic: dynamic[name],
      labels: toLabels(statics[name]),
      fetchedAt: 0,
      stale: false,
    })),
  })
  return flattenSnapshot(snapshot).filter((s) => s.def.category === 'base')
}

export async function writeRoads(file: string, raw: RawRoads): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, encodeRoads(raw, ROADS_MAGIC, ROADS_VERSION))
}

export async function readRoads(file: string): Promise<RawRoads> {
  const b = await readFile(file)
  return parseRoads(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}

// ---------------------------------------------------------------------------------------
// LogiWaze (local reference only)

const LOGIWAZE_URL =
  'https://raw.githubusercontent.com/NoUDerp/LogiWaze/master/road_source.geojson'
const LOGIWAZE_CACHE = '.data-cache/road_source.geojson'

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

/** Same tier mapping LogiWaze applies: raw 0..4 -> 1 (mud), 2 (dirt), 3 (paved). */
const finalTier = (raw: number | undefined): number => {
  const clamped = Math.min(3, Math.max(1, raw ?? 1))
  return 3 - clamped + 1
}

/** Converts LogiWaze's road source, downloading it into .data-cache/ on first use. */
export async function logiwazeRoads(
  log: (msg: string) => void = () => {},
): Promise<RawRoads> {
  if (!existsSync(LOGIWAZE_CACHE)) {
    const res = await fetch(LOGIWAZE_URL, {
      headers: { 'User-Agent': 'road-build-script' },
    })
    if (!res.ok) throw new Error(`road source: HTTP ${res.status}`)
    await mkdir(path.dirname(LOGIWAZE_CACHE), { recursive: true })
    await writeFile(LOGIWAZE_CACHE, new Uint8Array(await res.arrayBuffer()))
  }
  const source = JSON.parse(await readFile(LOGIWAZE_CACHE, 'utf8')) as {
    features: Array<Feature>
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

  const vertex = (merc: [number, number], region: string | undefined) => {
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
  log(
    `LogiWaze vertices: ${xs.length}, edges: ${edgesA.length}, inside own region: ${(share * 100).toFixed(2)}%`,
  )
  if (share < 0.97) {
    // A wrong transform would silently put every road in the wrong place.
    throw new Error('road coordinates do not line up with the region layout')
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(edgesA),
    edgesB: Uint32Array.from(edgesB),
    tiers: Uint8Array.from(tiers),
  }
}
