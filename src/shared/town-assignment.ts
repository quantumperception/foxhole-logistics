// Names for structures. The API gives structures no name; the game derives it from the
// nearest map label. "town" (nearest Major label) groups services; "locality" (nearest
// label of any kind) is what the game shows in tooltips.

import { REGION_H, REGION_W } from './hex-layout'
import { iconDef } from './icon-catalog'
import type { RegionLabel, Structure } from './snapshot-types'

/** Distance in region-image pixels, so x and y are comparable. */
export function labelDistance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot((a.x - b.x) * REGION_W, (a.y - b.y) * REGION_H)
}

export function nearestLabel(
  point: { x: number; y: number },
  labels: ReadonlyArray<RegionLabel>,
  majorOnly: boolean,
): RegionLabel | null {
  let best: RegionLabel | null = null
  let bestD = Infinity
  for (const label of labels) {
    if (majorOnly && !label.major) continue
    const d = labelDistance(point, label)
    if (d < bestD) {
      bestD = d
      best = label
    }
  }
  return best
}

export function assignNames(
  point: { x: number; y: number },
  labels: ReadonlyArray<RegionLabel>,
): { town: string | null; locality: string | null } {
  return {
    town: nearestLabel(point, labels, true)?.text ?? null,
    locality: nearestLabel(point, labels, false)?.text ?? null,
  }
}

export interface TownService {
  label: string
  count: number
  /** A structure type offering it, for its map icon. */
  iconType: number
}

/** Services offered by the structures that share a town, as short labels with counts. */
export function townServices(
  structures: ReadonlyArray<Structure>,
  town: string | null,
): Array<TownService> {
  if (town === null) return []
  const byLabel = new Map<string, TownService>()
  for (const s of structures) {
    if (s.town !== town) continue
    const label = iconDef(s.iconType).service
    if (label === null) continue
    const entry = byLabel.get(label)
    if (entry) entry.count++
    else byLabel.set(label, { label, count: 1, iconType: s.iconType })
  }
  return [...byLabel.values()].sort((a, b) => a.label.localeCompare(b.label))
}
