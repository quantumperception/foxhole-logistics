// Resolves pasted export rows to catalog items, and an export header to a site on the map.

import { REGION_H, REGION_W } from '../hex-layout'
import { foldName, regionByDisplayName } from '../regions'
import type { MapStructure } from '../map-model'
import type { ExportHeader, RawRow } from './csv-parser'
import type { ItemNameRow, StockpileItem } from './types'

export interface ItemIndex {
  byName: Map<string, ItemNameRow>
}

/** Index every known display name (English and localized), folded for comparison. */
export function buildItemIndex(
  catalog: ReadonlyArray<ItemNameRow>,
  extraEnglishNames: ReadonlyArray<string> = [],
): ItemIndex {
  const byName = new Map<string, ItemNameRow>()
  for (const row of catalog) {
    byName.set(foldName(row.name), row)
    for (const name of Object.values(row.locales)) {
      const key = foldName(name)
      if (!byName.has(key)) byName.set(key, row)
    }
  }
  // Vehicles and other shippables come from the recipe data, not the item catalog.
  for (const name of extraEnglishNames) {
    const key = foldName(name)
    if (!byName.has(key)) {
      byName.set(key, { code: name, name, category: 'Vehicles', locales: {} })
    }
  }
  return { byName }
}

/** "7.62mm (Crate)" -> ["7.62mm", "(Crate)"]; works for any language's crate word. */
function splitSuffix(name: string): [string, string] | null {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(name)
  return m ? [m[1], m[2]] : null
}

export function resolveItems(
  rows: ReadonlyArray<RawRow>,
  index: ItemIndex,
): Array<StockpileItem> {
  return rows.map((row) => {
    const whole = index.byName.get(foldName(row.name))
    if (whole) {
      return {
        code: whole.code,
        name: whole.name,
        quantity: row.quantity,
        crated: false,
        category: whole.category,
      }
    }
    const split = splitSuffix(row.name)
    const base = split ? index.byName.get(foldName(split[0])) : undefined
    if (base) {
      return {
        code: base.code,
        name: base.name,
        quantity: row.quantity,
        crated: true,
        category: base.category,
      }
    }
    // Unknown rows are kept as pasted so nothing silently disappears.
    return {
      code: null,
      name: row.name,
      quantity: row.quantity,
      crated: split !== null,
      category: null,
    }
  })
}

export type StructureMatch =
  | { kind: 'exact' | 'near'; structure: MapStructure; distance: number }
  | { kind: 'none'; reason: 'unknown-region' | 'nothing-close' }

/** Normalized distances: the export prints the same coordinates the API uses. */
export const EXACT_TOLERANCE = 5e-4
export const NEAR_TOLERANCE = 0.01

function nearestIn(
  candidates: ReadonlyArray<MapStructure>,
  x: number,
  y: number,
): { structure: MapStructure; distance: number } | null {
  let best: MapStructure | null = null
  let bestD = Infinity
  for (const s of candidates) {
    // Compare in pixels so x and y weigh the same, then convert back to normalized.
    const d = Math.hypot((s.x - x) * REGION_W, (s.y - y) * REGION_H) / REGION_W
    if (d < bestD) {
      bestD = d
      best = s
    }
  }
  return best ? { structure: best, distance: bestD } : null
}

/**
 * Find the structure an export came from. The header names the hex in the game's
 * language; when that cannot be resolved (localized client), an exact coordinate match
 * that is unique across the whole map is accepted instead.
 */
export function matchStructure(
  header: Pick<ExportHeader, 'hexDisplay' | 'x' | 'y'>,
  structures: ReadonlyArray<MapStructure>,
): StructureMatch {
  const capable = structures.filter((s) => s.def.stockpileCapable)
  const region = regionByDisplayName(header.hexDisplay)
  if (region) {
    const hit = nearestIn(
      capable.filter((s) => s.region === region.apiName),
      header.x,
      header.y,
    )
    if (!hit || hit.distance > NEAR_TOLERANCE) {
      return { kind: 'none', reason: 'nothing-close' }
    }
    return {
      kind: hit.distance <= EXACT_TOLERANCE ? 'exact' : 'near',
      ...hit,
    }
  }
  const exact = capable.filter(
    (s) =>
      Math.hypot((s.x - header.x) * REGION_W, (s.y - header.y) * REGION_H) /
        REGION_W <=
      EXACT_TOLERANCE,
  )
  if (exact.length === 1) {
    return { kind: 'exact', structure: exact[0], distance: 0 }
  }
  return { kind: 'none', reason: 'unknown-region' }
}

/** Region and world position for an export that matches no structure (a pinned site). */
export function exportRegion(header: Pick<ExportHeader, 'hexDisplay'>) {
  return regionByDisplayName(header.hexDisplay) ?? null
}
