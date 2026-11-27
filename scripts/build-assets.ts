// One-off asset build: downloads the official War API art (clapfoot/warapi, CC BY-NC 4.0)
// at a pinned commit and emits web formats. Outputs are committed, so builds need no network.
//
//   npx tsx scripts/build-assets.ts
//
// Regions -> public/map/regions/<ApiRegionName>.webp (hex-masked)
// Icons   -> public/map/icons/atlas.png + atlas.json (neutral / Colonial / Warden variants)

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type { OverlayOptions } from 'sharp'
import { decodeTga } from '@lunapaint/tga-codec'
import { ALL_ICON_DEFS, UNKNOWN_ICON_FILE } from '../src/shared/icon-catalog'
import { insideHex } from '../src/shared/hex-layout'
import { REGIONS } from '../src/shared/regions'

const COMMIT = 'f13e3bf28c105842e4890363b1196cd1e5569c2f'
const RAW = `https://raw.githubusercontent.com/clapfoot/warapi/${COMMIT}/Images`
const TREE = `https://api.github.com/repos/clapfoot/warapi/git/trees/${COMMIT}?recursive=1`
const CACHE = '.asset-cache'
const OUT_REGIONS = 'public/map/regions'
const OUT_ICONS = 'public/map/icons'
const HEADERS = { 'User-Agent': 'asset-build-script' }

const TINTS: Record<string, [number, number, number] | null> = {
  NONE: null,
  COLONIALS: [0x51, 0x6c, 0x4b],
  WARDENS: [0x24, 0x56, 0x82],
}

interface Rgba {
  data: Uint8Array
  width: number
  height: number
}

async function download(relPath: string): Promise<Uint8Array> {
  const cached = path.join(CACHE, relPath)
  if (existsSync(cached)) return new Uint8Array(await readFile(cached))
  const res = await fetch(`${RAW}/${relPath}`, { headers: HEADERS })
  if (!res.ok) throw new Error(`download ${relPath}: HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  await mkdir(path.dirname(cached), { recursive: true })
  await writeFile(cached, bytes)
  return bytes
}

async function loadTga(relPath: string): Promise<Rgba> {
  const decoded = await decodeTga(await download(relPath))
  const { data, width, height } = decoded.image
  return { data: new Uint8Array(data), width, height }
}

/** "MapDeadlandsHex.TGA" and "DeadLandsHex" both normalize to "deadlands". */
const norm = (name: string) =>
  name
    .replace(/\.tga$/i, '')
    .replace(/^Map/, '')
    .replace(/Hex$/, '')
    .toLowerCase()

async function listFiles(): Promise<{
  maps: Array<string>
  icons: Array<string>
}> {
  const res = await fetch(TREE, { headers: HEADERS })
  if (!res.ok) throw new Error(`tree listing: HTTP ${res.status}`)
  const tree = (await res.json()) as { tree: Array<{ path: string }> }
  const under = (dir: string) =>
    tree.tree
      .map((t) => t.path)
      .filter((p) => p.startsWith(`Images/${dir}/`))
      .map((p) => p.slice(`Images/${dir}/`.length))
  return { maps: under('Maps'), icons: under('MapIcons') }
}

async function buildRegions(mapFiles: Array<string>): Promise<void> {
  await mkdir(OUT_REGIONS, { recursive: true })
  const byNorm = new Map(mapFiles.map((f) => [norm(f), f]))
  const missing: Array<string> = []
  for (const region of REGIONS) {
    const file = byNorm.get(norm(region.apiName))
    if (!file) {
      missing.push(region.apiName)
      continue
    }
    const img = await loadTga(`Maps/${file}`)
    // Cut the rectangle down to the flat-top hex so neighbouring regions do not overlap.
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const inside = insideHex((x + 0.5) / img.width, (y + 0.5) / img.height)
        img.data[(y * img.width + x) * 4 + 3] = inside ? 255 : 0
      }
    }
    await sharp(img.data, {
      raw: { width: img.width, height: img.height, channels: 4 },
    })
      .webp({ quality: 82 })
      .toFile(path.join(OUT_REGIONS, `${region.apiName}.webp`))
  }
  if (missing.length > 0) {
    throw new Error(`no region image for: ${missing.join(', ')}`)
  }
  console.log(`regions: ${REGIONS.length} written`)
}

function tint(img: Rgba, color: [number, number, number] | null): Uint8Array {
  if (!color) return img.data
  const out = new Uint8Array(img.data)
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.round((out[i] * color[0]) / 255)
    out[i + 1] = Math.round((out[i + 1] * color[1]) / 255)
    out[i + 2] = Math.round((out[i + 2] * color[2]) / 255)
  }
  return out
}

async function unknownIcon(size: number): Promise<Rgba> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 6}" fill="none" stroke="#ffffff" stroke-width="4"/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="sans-serif" font-size="${size / 2}" font-weight="700" fill="#ffffff">?</text>
  </svg>`
  const { data, info } = await sharp(Buffer.from(svg))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data: new Uint8Array(data), width: info.width, height: info.height }
}

async function buildIcons(iconFiles: Array<string>): Promise<void> {
  await mkdir(OUT_ICONS, { recursive: true })
  const byStem = new Map(
    iconFiles.map((f) => [f.replace(/\.tga$/i, '').toLowerCase(), f]),
  )
  const CELL = 48
  const PAD = 2
  const stems = [...new Set(ALL_ICON_DEFS.map((d) => d.iconFile))]
  const sources: Array<{ stem: string; img: Rgba }> = []
  for (const stem of stems) {
    const file = byStem.get(stem.toLowerCase())
    if (!file) throw new Error(`no icon file for ${stem}`)
    const img = await loadTga(`MapIcons/${file}`)
    if (img.width !== CELL || img.height !== CELL) {
      // Normalize odd sizes so every atlas cell is the same.
      const { data } = await sharp(img.data, {
        raw: { width: img.width, height: img.height, channels: 4 },
      })
        .resize(CELL, CELL, { fit: 'contain', background: '#00000000' })
        .raw()
        .toBuffer({ resolveWithObject: true })
      sources.push({
        stem,
        img: { data: new Uint8Array(data), width: CELL, height: CELL },
      })
    } else {
      sources.push({ stem, img })
    }
  }
  sources.push({ stem: UNKNOWN_ICON_FILE, img: await unknownIcon(CELL) })

  const teams = Object.keys(TINTS)
  const cells = sources.length * teams.length
  const cols = 16
  const rows = Math.ceil(cells / cols)
  const step = CELL + PAD
  const mapping: Record<
    string,
    { x: number; y: number; width: number; height: number }
  > = {}
  const composites: Array<OverlayOptions> = []
  let i = 0
  for (const { stem, img } of sources) {
    for (const team of teams) {
      const x = (i % cols) * step + PAD
      const y = Math.floor(i / cols) * step + PAD
      mapping[`${stem}:${team}`] = { x, y, width: CELL, height: CELL }
      composites.push({
        input: Buffer.from(tint(img, TINTS[team])),
        raw: { width: CELL, height: CELL, channels: 4 },
        left: x,
        top: y,
      })
      i++
    }
  }
  await sharp({
    create: {
      width: cols * step + PAD,
      height: rows * step + PAD,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toFile(path.join(OUT_ICONS, 'atlas.png'))
  await writeFile(
    path.join(OUT_ICONS, 'atlas.json'),
    `${JSON.stringify(mapping, null, 2)}\n`,
  )
  console.log(`icons: ${cells} cells written`)
}

const files = await listFiles()
await buildRegions(files.maps)
await buildIcons(files.icons)
