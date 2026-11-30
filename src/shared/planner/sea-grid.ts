// Turns a water mask of the world map into a navigable sea graph. The graph uses the same
// format as the road graph (see road-graph.ts), so loading and routing code is shared.
// Pure and image-free so it can be tested on tiny rasters; scripts/build-sea.ts feeds it.

import type { RawRoads } from './road-graph'

/** Cell edge of the shipped sea graph in world units (~51 m). */
export const SEA_CELL = 24

export interface SeaRaster {
  /** Raster size in world units (one pixel = one world unit). */
  width: number
  height: number
  /** World coordinates of the raster's top-left pixel. */
  originX: number
  originY: number
  /** 1 where the map art shows water. */
  water: Uint8Array
  /** 1 where the map art exists at all (outside the hexes there is no data). */
  covered: Uint8Array
}

export interface SeaGridOptions {
  /** Cell edge in world units. */
  cell: number
  /** Share of a cell that must be water for ships to use it (0..1). */
  minWater: number
}

/**
 * Map water is a flat blue-grey (~166,174,169) and land a warm tan, so blue and green
 * against red tell them apart. Snow (~204,206,196) is as grey as water but brighter, so
 * the red channel caps it: water stays below ~180, snow sits above ~195.
 */
export function isWaterPixel(r: number, g: number, b: number): boolean {
  return r < 185 && b - r > -15 && g - r > -8
}

/**
 * One vertex per navigable cell, joined to its 8 neighbours. A diagonal is only allowed
 * when both cells it squeezes between are navigable, so ships never cut a corner of land.
 * Every edge has tier 0, which the router treats as full speed.
 */
export function buildSeaRaw(raster: SeaRaster, opts: SeaGridOptions): RawRoads {
  const { cell } = opts
  const cols = Math.floor(raster.width / cell)
  const rows = Math.floor(raster.height / cell)
  const full = cell * cell
  const index = new Int32Array(cols * rows).fill(-1)
  const xs: Array<number> = []
  const ys: Array<number> = []
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let water = 0
      let covered = 0
      for (let y = cy * cell; y < (cy + 1) * cell; y++) {
        const row = y * raster.width
        for (let x = cx * cell; x < (cx + 1) * cell; x++) {
          water += raster.water[row + x]
          covered += raster.covered[row + x]
        }
      }
      if (covered === full && water >= opts.minWater * full) {
        index[cy * cols + cx] = xs.length
        xs.push(raster.originX + (cx + 0.5) * cell)
        ys.push(raster.originY + (cy + 0.5) * cell)
      }
    }
  }
  const at = (cx: number, cy: number) =>
    cx < 0 || cy < 0 || cx >= cols || cy >= rows ? -1 : index[cy * cols + cx]
  const edgesA: Array<number> = []
  const edgesB: Array<number> = []
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const a = at(cx, cy)
      if (a === -1) continue
      const right = at(cx + 1, cy)
      const down = at(cx, cy + 1)
      if (right !== -1) {
        edgesA.push(a)
        edgesB.push(right)
      }
      if (down !== -1) {
        edgesA.push(a)
        edgesB.push(down)
      }
      const downRight = at(cx + 1, cy + 1)
      if (downRight !== -1 && right !== -1 && down !== -1) {
        edgesA.push(a)
        edgesB.push(downRight)
      }
      const downLeft = at(cx - 1, cy + 1)
      if (downLeft !== -1 && down !== -1 && at(cx - 1, cy) !== -1) {
        edgesA.push(a)
        edgesB.push(downLeft)
      }
    }
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(edgesA),
    edgesB: Uint32Array.from(edgesB),
    tiers: new Uint8Array(edgesA.length),
  }
}
