// Improved Map Mod (IMM, Rustard, rustard.itch.io/improved-map-mod) layers. NO published
// licence: the processed layers in public/map/imm/ are gitignored and must not be deployed
// until the author has given written permission (record it in LICENSES.md). Without the
// folder the app simply shows no IMM toggles.
//
// scripts/build-imm.ts writes one hex-masked WebP per layer and region plus a manifest;
// the client reads the manifest to know what exists.

import { REGION_H, REGION_W, insideHex } from './hex-layout'
import { REGIONS } from './regions'
import type { RegionDef } from './regions'

export type ImmKind = 'base' | 'overlay'

export interface ImmLayerDef {
  /** Folder name, both in the source folder and under public/map/imm/. */
  dir: string
  label: string
  kind: ImmKind
  /** Layers sharing a group are mutually exclusive. All base layers share one group. */
  group: string | null
  /** Output size; the full-detail base keeps twice the region-art resolution. */
  scale: 1 | 2
}

/** Known layers, in draw order (bottom first). Folders not listed here become overlays. */
export const IMM_LAYERS: ReadonlyArray<ImmLayerDef> = [
  { dir: 'BaseMap', label: 'IMM base', kind: 'base', group: 'base', scale: 1 },
  {
    dir: 'BaseMapFull',
    label: 'IMM full detail',
    kind: 'base',
    group: 'base',
    scale: 2,
  },
  {
    dir: 'BaseMapTopo',
    label: 'IMM topographic',
    kind: 'base',
    group: 'base',
    scale: 1,
  },
  {
    dir: 'UnderWaterRocksStripes',
    label: 'Underwater rocks',
    kind: 'overlay',
    group: null,
    scale: 1,
  },
  { dir: 'Rocks', label: 'Rocks', kind: 'overlay', group: null, scale: 1 },
  {
    dir: 'Glaciers',
    label: 'Glaciers',
    kind: 'overlay',
    group: null,
    scale: 1,
  },
  { dir: 'RDZ', label: 'Rapid decay', kind: 'overlay', group: 'rdz', scale: 1 },
  {
    dir: 'DarkRDZ',
    label: 'Rapid decay (dark)',
    kind: 'overlay',
    group: 'rdz',
    scale: 1,
  },
  { dir: 'Bulwark', label: 'Bulwark', kind: 'overlay', group: null, scale: 1 },
  {
    dir: 'RoadsSingle',
    label: 'Roads',
    kind: 'overlay',
    group: 'roads',
    scale: 1,
  },
  {
    dir: 'RoadsMulti',
    label: 'Road tiers',
    kind: 'overlay',
    group: 'roads',
    scale: 1,
  },
  {
    dir: 'RailBridge',
    label: 'Rail & bridges',
    kind: 'overlay',
    group: null,
    scale: 1,
  },
]

export function immLayerDef(dir: string): ImmLayerDef {
  return (
    IMM_LAYERS.find((l) => l.dir === dir) ?? {
      dir,
      label: dir,
      kind: 'overlay',
      group: null,
      scale: 1,
    }
  )
}

export interface ImmManifest {
  schema: 1
  /** Layer folder -> API region names that have an image. */
  layers: Record<string, Array<string>>
}

/** Layer folders present in a manifest, in draw order. */
export function manifestLayers(manifest: ImmManifest): Array<ImmLayerDef> {
  const known = IMM_LAYERS.filter((l) => l.dir in manifest.layers)
  const extra = Object.keys(manifest.layers)
    .filter((dir) => !IMM_LAYERS.some((l) => l.dir === dir))
    .sort()
    .map(immLayerDef)
  return [...known, ...extra]
}

/** "MapDeadlandsHex.png", "DeadLandsHex.webp" and "DeadLands" all fold to "deadlands". */
export function foldTextureName(file: string): string {
  return file
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/^Map/, '')
    .replace(/Hex$/, '')
    .toLowerCase()
}

const BY_FOLD = new Map(REGIONS.map((r) => [foldTextureName(r.apiName), r]))

/** The region an IMM texture file belongs to, or undefined for anything else. */
export function regionForTexture(file: string): RegionDef | undefined {
  return BY_FOLD.get(foldTextureName(file))
}

/**
 * Cuts an RGBA image of a region's bounding rectangle down to its hex, in place. Alpha is
 * multiplied, not set, so the transparency of overlay layers survives.
 */
export function maskToHex(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!insideHex((x + 0.5) / width, (y + 0.5) / height)) {
        data[(y * width + x) * 4 + 3] = 0
      }
    }
  }
}

export function immSize(def: ImmLayerDef): { width: number; height: number } {
  return { width: REGION_W * def.scale, height: REGION_H * def.scale }
}

/**
 * Applies a toggle to the selected overlays: turning one on drops the others of its group.
 */
export function toggleOverlay(
  selected: ReadonlyArray<string>,
  dir: string,
): Array<string> {
  if (selected.includes(dir)) return selected.filter((d) => d !== dir)
  const group = immLayerDef(dir).group
  return [
    ...selected.filter((d) => group === null || immLayerDef(d).group !== group),
    dir,
  ]
}
