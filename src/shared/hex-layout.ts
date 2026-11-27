// World layout of the flat-top region hexes. World units are region-image pixels;
// y grows downward (image space), DeadLands is centred on the origin.

import type { RegionDef } from './regions'

export const REGION_W = 1024
export const REGION_H = 888

/** A region's bounding rectangle is 2184 m wide in game. */
export const METRES_PER_UNIT = 2184 / REGION_W

export interface Point {
  x: number
  y: number
}

export function regionCenter(r: Pick<RegionDef, 'q' | 'p'>): Point {
  return {
    x: r.p * 0.75 * REGION_W,
    y: r.q * REGION_H + (r.p * REGION_H) / 2,
  }
}

/** [left, top, right, bottom] of the region's bounding rectangle. */
export function regionBounds(
  r: Pick<RegionDef, 'q' | 'p'>,
): [number, number, number, number] {
  const c = regionCenter(r)
  return [
    c.x - REGION_W / 2,
    c.y - REGION_H / 2,
    c.x + REGION_W / 2,
    c.y + REGION_H / 2,
  ]
}

/** Normalized region coordinates (0..1, origin top-left) to world coordinates. */
export function toWorld(
  r: Pick<RegionDef, 'q' | 'p'>,
  x: number,
  y: number,
): Point {
  const [left, top] = regionBounds(r)
  return { x: left + x * REGION_W, y: top + y * REGION_H }
}

export function toRegion(r: Pick<RegionDef, 'q' | 'p'>, world: Point): Point {
  const [left, top] = regionBounds(r)
  return { x: (world.x - left) / REGION_W, y: (world.y - top) / REGION_H }
}

/** Corners of the flat-top hex, clockwise from the left corner. */
export function regionHexCorners(
  r: Pick<RegionDef, 'q' | 'p'>,
): Array<[number, number]> {
  const c = regionCenter(r)
  const hw = REGION_W / 2
  const hh = REGION_H / 2
  return [
    [c.x - hw, c.y],
    [c.x - hw / 2, c.y - hh],
    [c.x + hw / 2, c.y - hh],
    [c.x + hw, c.y],
    [c.x + hw / 2, c.y + hh],
    [c.x - hw / 2, c.y + hh],
  ]
}

/** True when a normalized point lies inside the region's hex (not just its rectangle). */
export function insideHex(x: number, y: number): boolean {
  const dx = Math.abs(x - 0.5)
  const dy = Math.abs(y - 0.5)
  if (dx > 0.5 || dy > 0.5) return false
  // Slanted edges run from (0.25, 0.5) to (0.5, 0) in |dx|,|dy| space.
  return dy <= (0.5 - dx) * 2
}

export function worldDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}
