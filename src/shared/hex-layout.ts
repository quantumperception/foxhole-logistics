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

/** The in-game map grid: 125 m squares, lettered from the left and numbered from the top. */
export const GRID_CELL_METRES = 125
export const GRID_CELL_UNITS = GRID_CELL_METRES / METRES_PER_UNIT
/** A–Q: 17 × 125 m fits in the 2184 m region width. */
export const GRID_COLS = Math.floor(REGION_W / GRID_CELL_UNITS)
/** 1–15. */
export const GRID_ROWS = Math.floor(REGION_H / GRID_CELL_UNITS)

/**
 * In-game grid reference of a normalized region point, e.g. "G7 k3": column letter, row
 * number, then the keypad position inside the square (7 8 9 on top, 1 2 3 at the bottom).
 * Points past the last full square are clamped into it.
 */
export function gridRef(x: number, y: number): string {
  const gx = (x * REGION_W) / GRID_CELL_UNITS
  const gy = (y * REGION_H) / GRID_CELL_UNITS
  const col = clampInt(Math.floor(gx), GRID_COLS - 1)
  const row = clampInt(Math.floor(gy), GRID_ROWS - 1)
  const subCol = clampInt(Math.floor((gx - col) * 3), 2)
  const subRow = clampInt(Math.floor((gy - row) * 3), 2)
  const keypad = (2 - subRow) * 3 + subCol + 1
  return `${String.fromCharCode(65 + col)}${row + 1} k${keypad}`
}

function clampInt(v: number, max: number): number {
  return Math.min(max, Math.max(0, v))
}

/** The region whose hex contains a world point, or null outside the map. */
export function regionAt<T extends Pick<RegionDef, 'q' | 'p'>>(
  regions: ReadonlyArray<T>,
  world: Point,
): T | null {
  for (const r of regions) {
    const n = toRegion(r, world)
    if (insideHex(n.x, n.y)) return r
  }
  return null
}

/**
 * Normalized extent of the hex along a grid line: for a vertical line at x, the [top,
 * bottom] it spans; for a horizontal line at y, [left, right]. Null when the line misses.
 */
export function hexSpan(
  axis: 'vertical' | 'horizontal',
  at: number,
): [number, number] | null {
  const d = Math.abs(at - 0.5)
  if (d > 0.5) return null
  // Slanted edges: |dy| <= (0.5 - |dx|) * 2, capped by the flat top and bottom.
  const half = axis === 'vertical' ? Math.min(0.5, (0.5 - d) * 2) : 0.5 - d / 2
  return [0.5 - half, 0.5 + half]
}
