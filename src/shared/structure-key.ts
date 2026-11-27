// Stable identity for structures. The API gives items no id, so the key is derived from
// what does not change during a war: region, family and position. Team, flags and tier are
// deliberately excluded (they change on capture or upgrade).

import { iconDef } from './icon-catalog'

const Q = 1e4

export interface Anchor {
  region: string
  family: string
  x: number
  y: number
}

export function structureKey(
  region: string,
  iconType: number,
  x: number,
  y: number,
): string {
  const family = iconDef(iconType).family
  return `${region}|${family}|${Math.round(x * Q)}|${Math.round(y * Q)}`
}

export function anchorOf(
  region: string,
  iconType: number,
  x: number,
  y: number,
): Anchor {
  return { region, family: iconDef(iconType).family, x, y }
}

/** Max normalized distance at which a moved structure is still considered the same one. */
export const REBIND_TOLERANCE = 0.002

/**
 * Find the structure an anchor refers to when its exact key is gone (e.g. the API nudged
 * its coordinates): the nearest same-family structure in the same region, within tolerance.
 */
export function rebindByAnchor<
  T extends { key: string; iconType: number; x: number; y: number },
>(anchor: Anchor, candidates: ReadonlyArray<T>): T | null {
  let best: T | null = null
  let bestD = REBIND_TOLERANCE
  for (const c of candidates) {
    if (iconDef(c.iconType).family !== anchor.family) continue
    const d = Math.hypot(c.x - anchor.x, c.y - anchor.y)
    if (d <= bestD) {
      bestD = d
      best = c
    }
  }
  return best
}
