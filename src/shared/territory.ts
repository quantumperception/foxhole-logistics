// Town territory. Each hex is split among its Major labels by distance: a Voronoi diagram
// clipped to the hex. assignNames (town-assignment.ts) gives each structure its town by
// the same nearest-Major-label rule, so a cell holds exactly the structures named after its
// town, and the cell's owner is the team holding that town's control point.

import { REGION_H, REGION_W, regionBounds } from './hex-layout'
import { isControlPoint } from './icon-catalog'
import type { StaticData } from './snapshot-types'
import type { TeamId } from './warapi-types'

export type Polygon = Array<[number, number]>

export interface TerritoryCell {
  region: string
  town: string
  /** Hex-clipped cell in world coordinates. */
  polygon: Polygon
}

/** The flat-top hex in region pixels (origin at the image's top-left), clockwise. */
export function hexPolygonPixels(): Polygon {
  return [
    [0, REGION_H / 2],
    [REGION_W / 4, 0],
    [(REGION_W * 3) / 4, 0],
    [REGION_W, REGION_H / 2],
    [(REGION_W * 3) / 4, REGION_H],
    [REGION_W / 4, REGION_H],
  ]
}

/**
 * Keeps the part of a convex polygon where nx·x + ny·y <= c (one Sutherland–Hodgman pass).
 */
export function clipHalfPlane(
  poly: Polygon,
  nx: number,
  ny: number,
  c: number,
): Polygon {
  const out: Polygon = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    const da = nx * a[0] + ny * a[1] - c
    const db = nx * b[0] + ny * b[1] - c
    if (da <= 0) out.push(a)
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db)
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
    }
  }
  return out
}

/**
 * Voronoi cells of `sites` inside a convex `bounds`: cell i is every point of bounds at
 * least as close to site i as to any other. Cells are returned in site order. O(n²) in
 * sites, which is nothing for the handful of towns in a hex.
 */
export function voronoiCells(
  sites: ReadonlyArray<[number, number]>,
  bounds: Polygon,
): Array<Polygon> {
  return sites.map(([sx, sy], i) => {
    let cell = bounds
    for (let j = 0; j < sites.length && cell.length > 0; j++) {
      if (j === i) continue
      const [tx, ty] = sites[j]
      // |p - s|² <= |p - t|²  <=>  2p·(t - s) <= |t|² - |s|²
      const nx = tx - sx
      const ny = ty - sy
      if (nx === 0 && ny === 0) continue
      cell = clipHalfPlane(
        cell,
        nx,
        ny,
        (tx * tx + ty * ty - sx * sx - sy * sy) / 2,
      )
    }
    return cell
  })
}

/** Shoelace area; positive for either winding. */
export function polygonArea(poly: Polygon): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]
    const [x1, y1] = poly[(i + 1) % poly.length]
    a += x0 * y1 - x1 * y0
  }
  return Math.abs(a) / 2
}

/** Town cells for every region, in world coordinates. Labels are static: build once. */
export function buildTerritory(staticData: StaticData): Array<TerritoryCell> {
  const out: Array<TerritoryCell> = []
  const hex = hexPolygonPixels()
  for (const region of staticData.regions) {
    const majors = region.labels.filter((l) => l.major)
    if (majors.length === 0) continue
    // Region pixels, the same scale labelDistance measures in.
    const sites = majors.map(
      (l) => [l.x * REGION_W, l.y * REGION_H] as [number, number],
    )
    const [left, top] = regionBounds(region)
    voronoiCells(sites, hex).forEach((cell, i) => {
      if (cell.length < 3) return
      out.push({
        region: region.name,
        town: majors[i].text,
        polygon: cell.map(([x, y]) => [left + x, top + y]),
      })
    })
  }
  return out
}

export const territoryKey = (region: string, town: string) =>
  `${region}|${town}`

/**
 * Owner of each town, keyed by territoryKey: the team holding the town's control point
 * (town base, relic base or keep). A town with no control point has no entry.
 */
export function territoryTeams(
  structures: ReadonlyArray<{
    region: string
    town: string | null
    iconType: number
    team: TeamId
  }>,
): Map<string, TeamId> {
  const out = new Map<string, TeamId>()
  for (const s of structures) {
    if (s.town === null || !isControlPoint(s.iconType)) continue
    const key = territoryKey(s.region, s.town)
    // A held control point wins over a neutral one sharing the town.
    if (out.get(key) === undefined || out.get(key) === 'NONE') {
      out.set(key, s.team)
    }
  }
  return out
}
