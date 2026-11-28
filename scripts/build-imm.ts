// Builds the Improved Map Mod layers (Rustard, rustard.itch.io/improved-map-mod) from a
// local folder of per-region textures. The mod has NO published licence: the output in
// public/map/imm/ is gitignored and must not be committed or deployed until the author has
// given written permission (see src/shared/imm.ts).
//
//   npx tsx scripts/build-imm.ts <source-dir>        (or IMM_SOURCE_DIR=<source-dir>)
//
// <source-dir> holds one folder per layer, named as in IMM_LAYERS (BaseMap, RoadsMulti,
// RDZ, ...), each with one PNG, WebP or JPEG per region named by its game texture key
// ("MapDeadLandsHex.png") or API name ("DeadLandsHex.png"). TGA is not read: convert first.
//
// Output: public/map/imm/<layer>/<ApiRegionName>.webp (hex-masked) and manifest.json.

import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import {
  immLayerDef,
  immSize,
  maskToHex,
  regionForTexture,
} from '../src/shared/imm'
import { REGIONS } from '../src/shared/regions'
import type { ImmManifest } from '../src/shared/imm'

const OUT = 'public/map/imm'
const IMAGE = /\.(png|webp|jpe?g)$/i

const source = process.argv[2] ?? process.env.IMM_SOURCE_DIR
if (!source || !existsSync(source)) {
  console.error(
    'usage: npx tsx scripts/build-imm.ts <source-dir>  (one folder per IMM layer)',
  )
  process.exit(1)
}

const layerDirs = (await readdir(source, { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
if (layerDirs.length === 0) throw new Error(`no layer folders in ${source}`)

await rm(OUT, { recursive: true, force: true })
const manifest: ImmManifest = { schema: 1, layers: {} }
const problems: Array<string> = []

for (const dir of layerDirs) {
  const def = immLayerDef(dir)
  const { width, height } = immSize(def)
  const files = (await readdir(path.join(source, dir))).filter((f) =>
    IMAGE.test(f),
  )
  const done = new Set<string>()
  const unknown: Array<string> = []
  await mkdir(path.join(OUT, dir), { recursive: true })

  for (const file of files) {
    const region = regionForTexture(file)
    if (!region) {
      unknown.push(file)
      continue
    }
    if (done.has(region.apiName)) {
      problems.push(`${dir}: two files for ${region.apiName}`)
      continue
    }
    const { data, info } = await sharp(path.join(source, dir, file))
      .ensureAlpha()
      .resize(width, height, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true })
    maskToHex(data, info.width, info.height)
    await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .webp({ quality: def.kind === 'base' ? 82 : 90, alphaQuality: 100 })
      .toFile(path.join(OUT, dir, `${region.apiName}.webp`))
    done.add(region.apiName)
  }

  const missing = REGIONS.filter((r) => !done.has(r.apiName)).map(
    (r) => r.apiName,
  )
  console.log(
    `${dir} (${def.kind}): ${done.size}/${REGIONS.length} regions` +
      (missing.length ? `; missing ${missing.join(', ')}` : '') +
      (unknown.length ? `; skipped ${unknown.join(', ')}` : ''),
  )
  // A layer that matches almost nothing is named wrongly, not merely incomplete.
  if (done.size < REGIONS.length / 2) {
    problems.push(`${dir}: only ${done.size} regions matched`)
  }
  if (done.size > 0) manifest.layers[dir] = [...done].sort()
}

await writeFile(
  path.join(OUT, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
)
console.log(`wrote ${OUT}/manifest.json`)
if (problems.length > 0) {
  throw new Error(problems.join('\n'))
}
