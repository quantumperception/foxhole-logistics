import { describe, expect, it } from 'vitest'
import {
  ROADS_MAGIC,
  ROADS_VERSION,
  parseRoads,
} from '#/shared/planner/road-graph'
import {
  DEFAULT_JOIN,
  DEFAULT_TRACE,
  assembleRoads,
  encodeRoads,
  looksLikeBridge,
  polylineLength,
  simplifyPolyline,
  traceRegion,
} from '#/shared/planner/road-trace'
import type { RawRoads } from '#/shared/planner/road-graph'
import type { PolyGraph, RgbaImage } from '#/shared/planner/road-trace'

type Rgb = [number, number, number]
const TAN: Rgb = [178, 164, 137]
const CREAM: Rgb = [209, 204, 188]
const SNOW: Rgb = [205, 200, 188]
const SNOW_ROAD: Rgb = [190, 174, 148]
const WATER: Rgb = [150, 170, 178]
const ROCK: Rgb = [140, 128, 104]

function image(w: number, h: number, ground: Rgb): RgbaImage {
  const data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set([...ground, 255], i * 4)
  return { width: w, height: h, data }
}

/** Fills the rectangle [x0, x1) x [y0, y1). */
function fill(
  img: RgbaImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  c: Rgb,
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) img.data.set(c, (y * img.width + x) * 4)
  }
}

const totalLength = (g: PolyGraph) =>
  g.edges.reduce((sum, e) => sum + polylineLength(e.pts), 0)

function degreesOf(g: PolyGraph): Array<number> {
  const d = g.xs.map(() => 0)
  for (const e of g.edges) {
    d[e.a]++
    d[e.b]++
  }
  return d
}

/** True when the road vertices nearest to the two points are in one network. */
function connected(raw: RawRoads, p: [number, number], q: [number, number]) {
  const parent = Array.from(raw.xs, (_, i) => i)
  const find = (v: number): number =>
    parent[v] === v ? v : (parent[v] = find(parent[v]))
  for (let i = 0; i < raw.edgesA.length; i++) {
    parent[find(raw.edgesA[i])] = find(raw.edgesB[i])
  }
  const nearest = ([x, y]: [number, number]) => {
    let best = -1
    let bestD = Infinity
    for (let v = 0; v < raw.xs.length; v++) {
      const d = Math.hypot(raw.xs[v] - x, raw.ys[v] - y)
      if (d < bestD) {
        bestD = d
        best = v
      }
    }
    expect(bestD).toBeLessThan(10)
    return best
  }
  return find(nearest(p)) === find(nearest(q))
}

const assemble = (
  placed: Array<{ img: RgbaImage; left: number; top: number }>,
) =>
  assembleRoads(
    placed.map(({ img, left, top }) => ({
      graph: traceRegion(img, DEFAULT_TRACE),
      left,
      top,
    })),
    // The test roads are short; real networks below DEFAULT_JOIN.minNetwork are clutter.
    { ...DEFAULT_JOIN, minNetwork: 60 },
  )

describe('road tracing', () => {
  it('traces a straight road as one edge', () => {
    const img = image(140, 60, TAN)
    fill(img, 20, 28, 120, 32, CREAM)
    const g = traceRegion(img, DEFAULT_TRACE)
    expect(g.edges).toHaveLength(1)
    expect(totalLength(g)).toBeGreaterThan(90)
    expect(totalLength(g)).toBeLessThan(104)
  })

  it('finds dark roads on pale ground too', () => {
    const img = image(140, 60, SNOW)
    fill(img, 20, 28, 120, 33, SNOW_ROAD)
    const g = traceRegion(img, DEFAULT_TRACE)
    expect(g.edges).toHaveLength(1)
    expect(totalLength(g)).toBeGreaterThan(90)
  })

  it('ignores a plain edge between two kinds of ground', () => {
    const img = image(100, 100, TAN)
    fill(img, 50, 0, 100, 100, SNOW)
    expect(traceRegion(img, DEFAULT_TRACE).edges).toHaveLength(0)
  })

  it('ignores a dark rock ridge on snow', () => {
    const img = image(140, 60, SNOW)
    fill(img, 20, 27, 120, 33, ROCK)
    expect(traceRegion(img, DEFAULT_TRACE).edges).toHaveLength(0)
  })

  it('ignores short light patches in mottled ground', () => {
    const img = image(240, 240, TAN)
    // Seeded scatter of short patches, each at least 24 px from the others.
    let seed = 7
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const placed: Array<[number, number]> = []
    while (placed.length < 40) {
      const x = 10 + Math.floor(random() * 210)
      const y = 10 + Math.floor(random() * 210)
      if (placed.some(([px, py]) => Math.hypot(px - x, py - y) < 24)) continue
      placed.push([x, y])
      if (random() < 0.5) fill(img, x, y, x + 9, y + 4, CREAM)
      else fill(img, x, y, x + 4, y + 9, CREAM)
    }
    // Each patch passes the contrast test on its own...
    const unfiltered = { ...DEFAULT_TRACE, lineLength: 0, weakLength: 0 }
    expect(totalLength(traceRegion(img, unfiltered))).toBeGreaterThan(100)
    // ...but none keeps it along a road-length stretch.
    expect(totalLength(traceRegion(img, DEFAULT_TRACE))).toBe(0)
  })

  it('joins a faint road drawn in dashes into one road', () => {
    const img = image(160, 60, SNOW)
    for (let x = 20; x < 140; x += 16) fill(img, x, 27, x + 13, 33, SNOW_ROAD)
    const g = traceRegion(img, DEFAULT_TRACE)
    expect(g.edges).toHaveLength(1)
    expect(totalLength(g)).toBeGreaterThan(105)
  })

  it('makes a T-junction one node with three roads', () => {
    const img = image(140, 120, TAN)
    fill(img, 20, 28, 120, 32, CREAM)
    fill(img, 68, 32, 72, 100, CREAM)
    const g = traceRegion(img, DEFAULT_TRACE)
    const d = degreesOf(g)
    expect(g.edges).toHaveLength(3)
    expect(d.filter((n) => n === 3)).toHaveLength(1)
    expect(d.filter((n) => n === 1)).toHaveLength(3)
  })

  it('prunes a short spur but keeps a real branch', () => {
    const img = image(160, 120, TAN)
    fill(img, 20, 28, 140, 32, CREAM)
    fill(img, 50, 32, 54, 38, CREAM) // ~8 px stub
    fill(img, 100, 32, 104, 90, CREAM) // ~60 px branch
    const g = traceRegion(img, DEFAULT_TRACE)
    expect(g.edges).toHaveLength(3)
    expect(
      Math.min(...g.edges.map((e) => polylineLength(e.pts))),
    ).toBeGreaterThan(30)
  })

  it('bridges a narrow river the road crosses', () => {
    const img = image(160, 60, TAN)
    fill(img, 10, 28, 150, 32, CREAM)
    fill(img, 74, 0, 86, 60, WATER) // 12 px of water
    const { raw } = assemble([{ img, left: 0, top: 0 }])
    expect(connected(raw, [12, 30], [148, 30])).toBe(true)
  })

  it('recognises a bridge deck drawn over a river', () => {
    // Water at 48 <= x < 56 everywhere except the deck band 17 <= y < 24.
    const water = (x: number, y: number) =>
      x < 0 || y < 0 || x >= 100 || y >= 40
        ? 0
        : x >= 48 && x < 56 && (y < 17 || y >= 24)
          ? 2
          : 1
    expect(looksLikeBridge(water, 30, 20, 75, 20)).toBe(true)
    // All land: nothing to cross.
    expect(looksLikeBridge(water, 5, 20, 45, 20)).toBe(false)
    // Along the river rather than over a deck.
    expect(looksLikeBridge(water, 52, 0, 52, 15)).toBe(false)
  })

  it('does not bridge a gap wider than the limit', () => {
    const img = image(240, 60, TAN)
    fill(img, 10, 28, 230, 32, CREAM)
    fill(img, 105, 0, 135, 60, WATER) // 30 px of water
    const { raw } = assemble([{ img, left: 0, top: 0 }])
    expect(connected(raw, [12, 30], [228, 30])).toBe(false)
  })

  it('does not bridge two ends that do not face each other', () => {
    const img = image(220, 100, TAN)
    fill(img, 10, 28, 100, 32, CREAM)
    fill(img, 110, 44, 210, 48, CREAM) // parallel, offset 16 px down
    const { raw } = assemble([{ img, left: 0, top: 0 }])
    expect(connected(raw, [12, 30], [208, 46])).toBe(false)
  })

  it('joins a road across a region border', () => {
    const a = image(100, 60, TAN)
    fill(a, 20, 28, 100, 32, CREAM)
    const b = image(100, 60, TAN)
    fill(b, 0, 28, 80, 32, CREAM)
    const { raw } = assemble([
      { img: a, left: -100, top: 500 },
      { img: b, left: 0, top: 500 },
    ])
    expect(connected(raw, [-78, 530], [78, 530])).toBe(true)
    expect(Array.from(raw.tiers).every((t) => t === 2)).toBe(true)
  })

  it('simplifies polylines and round-trips through the file format', () => {
    const line = [0, 0, 1, 0.2, 2, 0, 3, 0.1, 4, 0]
    expect(simplifyPolyline(line, 1)).toEqual([0, 0, 4, 0])
    const img = image(140, 120, TAN)
    fill(img, 20, 28, 120, 32, CREAM)
    fill(img, 68, 32, 72, 100, CREAM)
    const { raw } = assemble([{ img, left: 0, top: 0 }])
    const bytes = encodeRoads(raw, ROADS_MAGIC, ROADS_VERSION)
    const back = parseRoads(bytes.buffer as ArrayBuffer)
    expect(Array.from(back.edgesA)).toEqual(Array.from(raw.edgesA))
    expect(Array.from(back.xs)).toEqual(Array.from(raw.xs))
    expect(Array.from(back.tiers)).toEqual(Array.from(raw.tiers))
  })
})
