import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { buildGraph, pathTo, shortestPaths } from '#/shared/planner/road-graph'
import { Router } from '#/shared/planner/router'
import { buildSeaRaw } from '#/shared/planner/sea-grid'
import {
  lineOfSight,
  polylineLength,
  seaCells,
  smoothPath,
} from '#/shared/planner/sea-path'
import type { SeaRaster } from '#/shared/planner/sea-grid'

const CELL = 10

/** One character per cell: '~' water, '#' land. */
function sea(rows: Array<string>) {
  const width = rows[0].length * CELL
  const height = rows.length * CELL
  const water = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      water[y * width + x] =
        rows[Math.floor(y / CELL)][Math.floor(x / CELL)] === '~' ? 1 : 0
    }
  }
  const raster: SeaRaster = {
    width,
    height,
    originX: 5000,
    originY: 3000,
    water,
    covered: new Uint8Array(width * height).fill(1),
  }
  return buildGraph(buildSeaRaw(raster, { cell: CELL, minWater: 1 }))
}

// Open water with an island in the middle.
const map = [
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~######~~~~~~',
  '~~~~~~~~######~~~~~~',
  '~~~~~~~~######~~~~~~',
  '~~~~~~~~######~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
  '~~~~~~~~~~~~~~~~~~~~',
]
const g = sea(map)
const cells = seaCells(g, CELL)
const at = (col: number, row: number): [number, number] => [
  5000 + (col + 0.5) * CELL,
  3000 + (row + 0.5) * CELL,
]
const vertexAt = (col: number, row: number) => {
  const [x, y] = at(col, row)
  for (let v = 0; v < g.vertexCount; v++) {
    if (g.xs[v] === x && g.ys[v] === y) return v
  }
  throw new Error('no vertex')
}

describe('sea path straightening', () => {
  it('sees across open water but not across land', () => {
    expect(lineOfSight(cells, at(0, 0), at(19, 2))).toBe(true)
    expect(lineOfSight(cells, at(0, 5), at(19, 5))).toBe(false)
  })

  it('makes a grid path shorter without crossing land', () => {
    const from = vertexAt(0, 9)
    const to = vertexAt(19, 0)
    const found = pathTo(
      g,
      shortestPaths(g, from, { speed: { road: 1, offRoad: 1 } }),
      to,
    )!
    const grid = found.vertices.map((v): [number, number] => [g.xs[v], g.ys[v]])
    const smooth = smoothPath(grid, cells)
    expect(smooth.length).toBeLessThan(grid.length)
    expect(polylineLength(smooth)).toBeLessThan(polylineLength(grid))
    expect(smooth[0]).toEqual(grid[0])
    expect(smooth.at(-1)).toEqual(grid.at(-1))
    for (let i = 1; i < smooth.length; i++) {
      expect(lineOfSight(cells, smooth[i - 1], smooth[i])).toBe(true)
    }
    // Never shorter than the straight line between the ends.
    const [x0, y0] = grid[0]
    const [x1, y1] = grid.at(-1)!
    expect(polylineLength(smooth)).toBeGreaterThan(Math.hypot(x1 - x0, y1 - y0))
  })

  it('times a ship on the straightened path the router draws', () => {
    const router = new Router(null, undefined, { graph: g, cell: CELL })
    const [wx, wy] = at(0, 9)
    const [ex, ey] = at(19, 0)
    router.add('west', wx, wy)
    router.add('east', ex, ey)
    router.addPort('west', 0)
    router.addPort('east', 0)
    // No roads: ask port to port, with a truck too slow to compete.
    const crawl = { road: 0.01, offRoad: 0.01 }
    const path = router.journeyPath('west', 'east', crawl, { speed: 1 })
    const j = router.journey('west', 'east', crawl, { speed: 1 })
    expect(path.via).toEqual({ from: 'west', to: 'east', mode: 'sea' })
    const sailed = path.segments.find((s) => s.mode === 'sea')!
    expect(j.seaSec).toBeCloseTo(sailed.metres, 6)
    expect(sailed.metres).toBeCloseTo(
      polylineLength(sailed.path) * METRES_PER_UNIT,
      6,
    )
  })
})
