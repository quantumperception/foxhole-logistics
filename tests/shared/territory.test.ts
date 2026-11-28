import { describe, expect, it } from 'vitest'
import { fixtures } from '../fixtures/load'
import {
  buildSnapshot,
  buildStaticData,
  toLabels,
} from '#/shared/build-snapshot'
import {
  GRID_COLS,
  GRID_ROWS,
  REGION_H,
  REGION_W,
  gridRef,
  hexSpan,
  insideHex,
  regionAt,
  regionCenter,
  toRegion,
} from '#/shared/hex-layout'
import { flattenSnapshot } from '#/shared/map-model'
import { REGIONS } from '#/shared/regions'
import {
  buildTerritory,
  clipHalfPlane,
  hexPolygonPixels,
  polygonArea,
  territoryKey,
  territoryTeams,
  voronoiCells,
} from '#/shared/territory'
import type { Polygon } from '#/shared/territory'

const statics = buildStaticData(
  Object.entries(fixtures.statics).map(([name, data]) => ({
    name,
    labels: toLabels(data),
  })),
)

function contains(poly: Polygon, [px, py]: [number, number]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
  }
  return inside
}

describe('voronoi clipping', () => {
  it('clips a square by a half-plane', () => {
    const square: Polygon = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]
    expect(polygonArea(clipHalfPlane(square, 1, 0, 4))).toBeCloseTo(40)
    expect(clipHalfPlane(square, 1, 0, -1)).toEqual([])
  })

  it('splits two sites along their bisector', () => {
    const square: Polygon = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]
    const [a, b] = voronoiCells(
      [
        [2, 5],
        [8, 5],
      ],
      square,
    )
    expect(polygonArea(a)).toBeCloseTo(50)
    expect(polygonArea(b)).toBeCloseTo(50)
  })

  it('gives a single site the whole bounds', () => {
    const hex = hexPolygonPixels()
    const [only] = voronoiCells([[100, 100]], hex)
    expect(polygonArea(only)).toBeCloseTo(polygonArea(hex))
  })
})

describe('buildTerritory', () => {
  const cells = buildTerritory(statics)
  const hexArea = polygonArea(hexPolygonPixels())

  it('gives every Major label its own cell, containing the label', () => {
    for (const region of statics.regions) {
      const majors = region.labels.filter((l) => l.major)
      const own = cells.filter((c) => c.region === region.name)
      expect(own.length).toBe(majors.length)
      const [left, top] = [
        regionCenter(region).x - REGION_W / 2,
        regionCenter(region).y - REGION_H / 2,
      ]
      for (const label of majors) {
        const cell = own.find((c) => c.town === label.text)
        expect(cell, `${region.name}: ${label.text}`).toBeDefined()
        expect(
          contains(cell!.polygon, [
            left + label.x * REGION_W,
            top + label.y * REGION_H,
          ]),
        ).toBe(true)
      }
    }
  })

  it('tiles each hex exactly', () => {
    for (const region of statics.regions) {
      const own = cells.filter((c) => c.region === region.name)
      if (own.length === 0) continue
      const total = own.reduce((sum, c) => sum + polygonArea(c.polygon), 0)
      expect(total / hexArea).toBeCloseTo(1, 6)
    }
  })

  it('agrees with the town names structures carry', () => {
    const snapshot = buildSnapshot({
      shard: 'able',
      now: 0,
      war: fixtures.war,
      regions: Object.entries(fixtures.dynamic).map(([name, dynamic]) => ({
        name,
        dynamic,
        labels: toLabels(fixtures.statics[name] ?? null),
        fetchedAt: 0,
        stale: false,
      })),
    })
    const structures = flattenSnapshot(snapshot)
    const byKey = new Map(cells.map((c) => [territoryKey(c.region, c.town), c]))
    let checked = 0
    for (const s of structures) {
      if (s.town === null) continue
      const cell = byKey.get(territoryKey(s.region, s.town))
      expect(cell, `${s.region}: ${s.town}`).toBeDefined()
      // Structures on a cell boundary can fall either way; skip the ambiguous ones.
      if (contains(cell!.polygon, [s.wx, s.wy])) checked++
    }
    expect(checked / structures.length).toBeGreaterThan(0.99)

    const teams = territoryTeams(structures)
    expect(teams.size).toBeGreaterThan(0)
    for (const team of teams.values()) {
      expect(['WARDENS', 'COLONIALS', 'NONE']).toContain(team)
    }
  })
})

describe('territoryTeams', () => {
  it('prefers a held control point over a neutral one in the same town', () => {
    const teams = territoryTeams([
      { region: 'R', town: 'T', iconType: 56, team: 'NONE' },
      { region: 'R', town: 'T', iconType: 45, team: 'WARDENS' },
      { region: 'R', town: 'T', iconType: 33, team: 'COLONIALS' },
      { region: 'R', town: null, iconType: 56, team: 'COLONIALS' },
    ])
    expect(teams.get(territoryKey('R', 'T'))).toBe('WARDENS')
    expect(teams.size).toBe(1)
  })
})

describe('map grid', () => {
  it('has the in-game 17 × 15 squares', () => {
    expect(GRID_COLS).toBe(17)
    expect(GRID_ROWS).toBe(15)
  })

  it('names squares and keypad positions', () => {
    expect(gridRef(0, 0)).toBe('A1 k7')
    expect(gridRef(0.999, 0.999)).toBe('Q15 k3')
    // Centre of the region: column I (9th), row 8, middle of the square.
    expect(gridRef(0.5, 0.5)).toMatch(/^I8 k\d$/)
  })

  it('locates the region under a world point', () => {
    for (const r of REGIONS) {
      expect(regionAt(REGIONS, regionCenter(r))).toBe(r)
    }
    expect(regionAt(REGIONS, { x: 1e6, y: 1e6 })).toBeNull()
  })

  it('spans grid lines across the hex only', () => {
    expect(hexSpan('vertical', 0.5)).toEqual([0, 1])
    expect(hexSpan('horizontal', 0.5)).toEqual([0, 1])
    expect(hexSpan('vertical', 1.2)).toBeNull()
    const [top] = hexSpan('vertical', 0.1)!
    const n = toRegion({ q: 0, p: 0 }, { x: 0, y: 0 })
    expect(n).toEqual({ x: 0.5, y: 0.5 })
    expect(insideHex(0.1, top + 0.001)).toBe(true)
    expect(insideHex(0.1, top - 0.01)).toBe(false)
  })
})
