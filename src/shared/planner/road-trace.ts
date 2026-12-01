// Traces a road graph from the region art (CC BY-NC 4.0, via clapfoot/warapi). Roads are
// thin bands, 3-10 px wide, that differ from the ground on both sides: cream on tan in most
// terrain, but darker tan on cream in snow, so the test is a two-sided colour contrast with
// no fixed road colour. Look-alikes are told apart by what roads share: they are never
// dark (rock ridges and outlines are), and they keep their contrast along a long stretch
// (mottled ground and the rims of rocks only flicker). Pure and image-free so it can be
// tested on tiny bitmaps; scripts/build-roads-from-art.ts feeds it. The output graph uses
// the road graph format (see road-graph.ts). It is an ESTIMATE: every edge is dirt, small
// gaps are guessed, and streets painted into town blocks are not visible in the art.

import { isWaterPixel } from './sea-grid'
import { EDGE_BRIDGE, EDGE_SQUARE } from './road-graph'
import type { RawRoads } from './road-graph'

export interface RgbaImage {
  width: number
  height: number
  /** RGBA, row major. Pixels with alpha < 255 are outside the region hex. */
  data: Uint8Array | Uint8ClampedArray
}

export interface MaskOptions {
  /** Distances (px) from a pixel to the ground on either side; one per road half-width. */
  sideOffsets: Array<number>
  /**
   * Darkest a road may be (luma 0..255). Roads are cream or tan; the dark bands that
   * otherwise pass the contrast test are rock ridges, cliffs and outlines.
   */
  minLuma: number
  /** RGB distance the centre must differ from both sides by, on average along the road. */
  minContrast: number
  /** How much a difference between the two sides counts against the contrast. */
  sidePenalty: number
  /**
   * Half-length (px) of the stretch along a road over which the contrast is averaged.
   * Roads keep their contrast; mottled ground and the rims of rocks only flicker.
   */
  lineLength: number
  /**
   * Shorter half-length (px) for weak road pixels, which are kept only when they touch a
   * full-length one (hysteresis): curves, junction approaches and road ends survive,
   * flicker that never forms a long line does not. 0 turns this off.
   */
  weakLength: number
  /**
   * Contrast a pixel needs itself in a direction before its stretch is averaged. Without
   * it a strong line passing through a pixel's window pulls the pixel in, growing needles
   * out of every bright spot.
   */
  minOwnContrast: number
}

export interface TraceOptions extends MaskOptions {
  /** Radius (px) of the morphological close that fills junctions and short breaks. */
  closeRadius: number
  /** How far (px) each road pixel is lengthened along its direction to close breaks. */
  extend: number
  /** Mask components smaller than this (px) are dropped before thinning. */
  minArea: number
  /** Dead-end branches shorter than this (px) are pruned. */
  spurLength: number
}

export interface JoinOptions {
  /** Ends this close (px) across a region border are joined in any direction. */
  borderSnap: number
  /** Largest gap (px) bridged between two ends that face each other. */
  maxGap: number
  /** Largest angle (degrees) between an end's direction and the gap. */
  maxAngle: number
  /** Largest gap (px) from an end to the side of another road. */
  maxSideGap: number
  /** Largest angle (degrees) between an end's direction and the road it joins. */
  sideAngle: number
  /**
   * Largest gap (px) joined over a bridge drawn in the art: land under the line, water on
   * both flanks. Needs a `WaterLookup`.
   */
  maxBridge: number
  /** Like maxBridge, for an end that meets the side of a road across a drawn bridge. */
  maxSideBridge: number
  /** Largest angle (degrees) between an end's direction and a drawn bridge. */
  bridgeAngle: number
  /** Connected networks shorter than this (px) are dropped. */
  minNetwork: number
  /**
   * Road ends this close (px) to a town hub are joined to it across the town square
   * (0 = off). Needs hubs, and a `WaterLookup` so no join crosses water.
   */
  squareRadius: number
  /** Douglas-Peucker tolerance (px) for the output polylines. */
  simplify: number
}

/** One world unit = one region-art pixel, ~2.13 m (see hex-layout.ts). */
export const DEFAULT_TRACE: TraceOptions = {
  sideOffsets: [3, 5, 7],
  minLuma: 158,
  minContrast: 24,
  sidePenalty: 0.6,
  lineLength: 10,
  weakLength: 5,
  minOwnContrast: 0,
  closeRadius: 1,
  extend: 6,
  minArea: 40,
  spurLength: 14,
}

export const DEFAULT_JOIN: JoinOptions = {
  borderSnap: 8,
  maxGap: 19,
  maxAngle: 70,
  maxSideGap: 19,
  sideAngle: 70,
  maxBridge: 150,
  maxSideBridge: 60,
  bridgeAngle: 25,
  minNetwork: 500,
  squareRadius: 0,
  simplify: 1,
}

// ---------------------------------------------------------------------------------------
// Road mask

/** Number of road directions tested, evenly spread over 180 degrees. */
const DIRECTIONS = 8

/** Unit normal of each tested direction: a road's ground lies at +-offset * normal. */
const NORMALS: Array<[number, number]> = Array.from(
  { length: DIRECTIONS },
  (_, k) => {
    const angle = (k * Math.PI) / DIRECTIONS
    return [Math.cos(angle), Math.sin(angle)]
  },
)

/** Unit step along a road whose normal is NORMALS[k]. */
const TANGENTS: Array<[number, number]> = NORMALS.map(([nx, ny]) => [-ny, nx])

/** 3x3 box blur of the colour channels, ignoring pixels outside the hex. */
function smooth(img: RgbaImage): Float32Array {
  const { width: w, height: h, data } = img
  const out = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          const i = (yy * w + xx) * 4
          if (data[i + 3] < 255) continue
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
          n++
        }
      }
      const o = (y * w + x) * 3
      if (n > 0) {
        out[o] = r / n
        out[o + 1] = g / n
        out[o + 2] = b / n
      }
    }
  }
  return out
}

/**
 * 1 where a pixel lies on a road. For each direction, a pixel scores how much it differs
 * from the ground on both sides while the two sides look alike, so a step edge (lake
 * shore, forest edge) scores low. The score is then averaged along the direction over
 * `lineLength` px each way: a road keeps its contrast over that stretch, mottled ground
 * and specks do not. Dark pixels and water never count.
 */
export function roadMask(
  img: RgbaImage,
  opts: MaskOptions,
  /** If given, receives the index of each road pixel's direction (see extendAlong). */
  dirs?: Uint8Array,
): Uint8Array {
  const { width: w, height: h, data } = img
  const n = w * h
  const c = smooth(img)
  const floor = -opts.minContrast
  const ceiling = 2 * opts.minContrast
  const dist = (i: number, j: number) => {
    const dr = c[i] - c[j]
    const dg = c[i + 1] - c[j + 1]
    const db = c[i + 2] - c[j + 2]
    return Math.sqrt(dr * dr + dg * dg + db * db)
  }
  const eligible = new Uint8Array(n)
  for (let p = 0; p < n; p++) {
    const a = p * 4
    if (data[a + 3] < 255) continue
    if (isWaterPixel(data[a], data[a + 1], data[a + 2])) continue
    const ci = p * 3
    if (0.3 * c[ci] + 0.59 * c[ci + 1] + 0.11 * c[ci + 2] < opts.minLuma)
      continue
    eligible[p] = 1
  }
  // Contrast per direction, clamped so one strong pixel cannot carry a whole stretch.
  const score = new Float32Array(DIRECTIONS * n).fill(floor)
  const offsets = NORMALS.map(([nx, ny]) =>
    opts.sideOffsets.map((d) => [Math.round(nx * d), Math.round(ny * d)]),
  )
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (!eligible[p]) continue
      const ci = p * 3
      for (let k = 0; k < DIRECTIONS; k++) {
        let best = floor
        for (const [ox, oy] of offsets[k]) {
          const x1 = x + ox
          const y1 = y + oy
          const x2 = x - ox
          const y2 = y - oy
          if (x1 < 0 || y1 < 0 || x1 >= w || y1 >= h) continue
          if (x2 < 0 || y2 < 0 || x2 >= w || y2 >= h) continue
          const p1 = y1 * w + x1
          const p2 = y2 * w + x2
          if (data[p1 * 4 + 3] < 255 || data[p2 * 4 + 3] < 255) continue
          const side = Math.min(dist(ci, p1 * 3), dist(ci, p2 * 3))
          const s = side - opts.sidePenalty * dist(p1 * 3, p2 * 3)
          if (s > best) best = s
        }
        score[k * n + p] = Math.min(ceiling, best)
      }
    }
  }
  // 2 = strong (long stretch), 1 = weak (short stretch only).
  const mask = new Uint8Array(n)
  const L = opts.lineLength
  const W = Math.min(opts.weakLength, L)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x
      if (!eligible[p]) continue
      let best = -Infinity
      let bestDir = 0
      let bestWeak = -Infinity
      let weakDir = 0
      for (let k = 0; k < DIRECTIONS; k++) {
        // The pixel itself must look like a road this way, or a strong line passing
        // through its window would pull it in and grow needles out of every bright spot.
        if (score[k * n + p] < opts.minOwnContrast) continue
        const [tx, ty] = TANGENTS[k]
        let sum = 0
        let inner = 0
        for (let s = -L; s <= L; s++) {
          const xx = Math.round(x + s * tx)
          const yy = Math.round(y + s * ty)
          const v =
            xx < 0 || yy < 0 || xx >= w || yy >= h
              ? floor
              : score[k * n + yy * w + xx]
          sum += v
          if (s >= -W && s <= W) inner += v
        }
        if (sum > best) {
          best = sum
          bestDir = k
        }
        if (inner > bestWeak) {
          bestWeak = inner
          weakDir = k
        }
      }
      if (best / (2 * L + 1) >= opts.minContrast) {
        mask[p] = 2
        if (dirs) dirs[p] = bestDir
      } else if (W > 0 && bestWeak / (2 * W + 1) >= opts.minContrast) {
        mask[p] = 1
        if (dirs) dirs[p] = weakDir
      }
    }
  }
  // Keep weak pixels only where they connect to strong ones.
  const stack: Array<number> = []
  for (let p = 0; p < n; p++) if (mask[p] === 2) stack.push(p)
  while (stack.length > 0) {
    const p = stack.pop()!
    const x = p % w
    const y = (p - x) / w
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx
        const yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (mask[q] === 1) {
          mask[q] = 2
          stack.push(q)
        }
      }
    }
  }
  for (let p = 0; p < n; p++) mask[p] = mask[p] === 2 ? 1 : 0
  return mask
}

/**
 * Lengthens every road pixel along its own direction by `length` px each way. Breaks in a
 * faint road and the hole at a junction close up, while scattered specks, which point
 * every which way, are not smeared into blobs as an isotropic close would.
 */
export function extendAlong(
  mask: Uint8Array,
  dirs: Uint8Array,
  w: number,
  h: number,
  length: number,
): Uint8Array {
  const out = mask.slice()
  for (let p = 0; p < w * h; p++) {
    if (!mask[p]) continue
    const x = p % w
    const y = (p - x) / w
    const [tx, ty] = TANGENTS[dirs[p]]
    for (let s = -length; s <= length; s++) {
      const xx = Math.round(x + s * tx)
      const yy = Math.round(y + s * ty)
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------
// Mask clean-up

function morph(
  mask: Uint8Array,
  w: number,
  h: number,
  dilate: boolean,
): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = !dilate
      for (let dy = -1; dy <= 1 && hit !== dilate; dy++) {
        const yy = y + dy
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const v =
            xx >= 0 && yy >= 0 && xx < w && yy < h ? mask[yy * w + xx] : 0
          if (dilate ? v === 1 : v === 0) {
            hit = dilate
            break
          }
        }
      }
      out[y * w + x] = hit ? 1 : 0
    }
  }
  return out
}

/**
 * Morphological close (dilate `radius` times, then erode as often): fills pinholes,
 * short breaks and the hole the contrast test leaves where roads meet.
 */
export function closeMask(
  mask: Uint8Array,
  w: number,
  h: number,
  radius = 1,
): Uint8Array {
  let m = mask
  for (let i = 0; i < radius; i++) m = morph(m, w, h, true)
  for (let i = 0; i < radius; i++) m = morph(m, w, h, false)
  return m
}

/** Clears 8-connected components smaller than `minArea` pixels, in place. */
export function removeSmallComponents(
  mask: Uint8Array,
  w: number,
  h: number,
  minArea: number,
): void {
  const seen = new Uint8Array(w * h)
  const stack: Array<number> = []
  const comp: Array<number> = []
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue
    comp.length = 0
    stack.push(start)
    seen[start] = 1
    while (stack.length > 0) {
      const p = stack.pop()!
      comp.push(p)
      const x = p % w
      const y = (p - x) / w
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const q = yy * w + xx
          if (mask[q] && !seen[q]) {
            seen[q] = 1
            stack.push(q)
          }
        }
      }
    }
    if (comp.length < minArea) for (const p of comp) mask[p] = 0
  }
}

/** Chamfer distance (px) from each mask pixel to the nearest background pixel. */
export function distanceToEdge(
  mask: Uint8Array,
  w: number,
  h: number,
): Float32Array {
  const d = new Float32Array(w * h)
  const D = Math.SQRT2
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? 1e9 : 0
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!d[i]) continue
      d[i] = Math.min(
        d[i],
        at(x - 1, y) + 1,
        at(x, y - 1) + 1,
        at(x - 1, y - 1) + D,
        at(x + 1, y - 1) + D,
      )
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (!d[i]) continue
      d[i] = Math.min(
        d[i],
        at(x + 1, y) + 1,
        at(x, y + 1) + 1,
        at(x + 1, y + 1) + D,
        at(x - 1, y + 1) + D,
      )
    }
  }
  return d
}

// ---------------------------------------------------------------------------------------
// Thinning

/** Zhang-Suen thinning to a one-pixel-wide, 8-connected skeleton. Returns a new mask. */
export function skeletonize(
  mask: Uint8Array,
  w: number,
  h: number,
): Uint8Array {
  const m = mask.slice()
  const px = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]
  let live: Array<number> = []
  for (let i = 0; i < w * h; i++) if (m[i]) live.push(i)
  const remove: Array<number> = []
  for (let changed = true; changed;) {
    changed = false
    for (let pass = 0; pass < 2; pass++) {
      remove.length = 0
      for (const i of live) {
        const x = i % w
        const y = (i - x) / w
        // Neighbours P2..P9 clockwise from north.
        const p2 = px(x, y - 1)
        const p3 = px(x + 1, y - 1)
        const p4 = px(x + 1, y)
        const p5 = px(x + 1, y + 1)
        const p6 = px(x, y + 1)
        const p7 = px(x - 1, y + 1)
        const p8 = px(x - 1, y)
        const p9 = px(x - 1, y - 1)
        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
        if (b < 2 || b > 6) continue
        const a =
          (p2 === 0 && p3 === 1 ? 1 : 0) +
          (p3 === 0 && p4 === 1 ? 1 : 0) +
          (p4 === 0 && p5 === 1 ? 1 : 0) +
          (p5 === 0 && p6 === 1 ? 1 : 0) +
          (p6 === 0 && p7 === 1 ? 1 : 0) +
          (p7 === 0 && p8 === 1 ? 1 : 0) +
          (p8 === 0 && p9 === 1 ? 1 : 0) +
          (p9 === 0 && p2 === 1 ? 1 : 0)
        if (a !== 1) continue
        if (pass === 0) {
          if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue
        } else if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue
        remove.push(i)
      }
      for (const i of remove) m[i] = 0
      if (remove.length > 0) changed = true
    }
    live = live.filter((i) => m[i] === 1)
  }
  // Drop staircase corners: a pixel whose only two neighbours are 4-adjacent to it and
  // touch each other diagonally adds nothing but a false junction.
  for (const i of live) {
    const x = i % w
    const y = (i - x) / w
    let n = 0
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && px(x + dx, y + dy)) n++
    if (n !== 2) continue
    const up = px(x, y - 1)
    const down = px(x, y + 1)
    const left = px(x - 1, y)
    const right = px(x + 1, y)
    if ((up || down) && (left || right) && up + down + left + right === 2) {
      m[i] = 0
    }
  }
  return m
}

// ---------------------------------------------------------------------------------------
// Graph

export interface PolyEdge {
  a: number
  b: number
  /** Flat [x0, y0, x1, y1, ...] from node a to node b, both included. */
  pts: Array<number>
  /** Mean road width in px, for tier experiments. */
  width: number
  /** Set by markBridges: the whole edge spans water. */
  bridge?: boolean
  /** Set by joinSquares: a drive across a town square, not a road drawn in the art. */
  square?: boolean
}

/** Nodes joined by polylines; pixel or world coordinates depending on the stage. */
export interface PolyGraph {
  xs: Array<number>
  ys: Array<number>
  edges: Array<PolyEdge>
}

export function polylineLength(pts: Array<number>): number {
  let len = 0
  for (let i = 2; i < pts.length; i += 2) {
    len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
  }
  return len
}

const N8: Array<[number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
]

/**
 * Junctions (3+ neighbours) and ends (1 neighbour) become nodes; the pixel chains between
 * them become edges. Touching junction pixels form one node at their centroid. `widthMap`
 * (distance to the mask edge) gives each edge a mean width.
 */
export function extractGraph(
  skel: Uint8Array,
  w: number,
  h: number,
  widthMap?: Float32Array,
): PolyGraph {
  const on = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < w && y < h && skel[y * w + x] === 1
  const degree = new Uint8Array(w * h)
  const pixels: Array<number> = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!skel[y * w + x]) continue
      pixels.push(y * w + x)
      let n = 0
      for (const [dx, dy] of N8) if (on(x + dx, y + dy)) n++
      degree[y * w + x] = n
    }
  }
  const nodeOf = new Int32Array(w * h).fill(-1)
  const xs: Array<number> = []
  const ys: Array<number> = []
  // Cluster junction pixels; ends and isolated pixels are nodes of their own.
  for (const p of pixels) {
    if (degree[p] === 2 || nodeOf[p] !== -1) continue
    const id = xs.length
    let sx = 0
    let sy = 0
    let n = 0
    const stack = [p]
    nodeOf[p] = id
    while (stack.length > 0) {
      const q = stack.pop()!
      const x = q % w
      const y = (q - x) / w
      sx += x
      sy += y
      n++
      if (degree[q] < 3) continue
      for (const [dx, dy] of N8) {
        if (!on(x + dx, y + dy)) continue
        const r = (y + dy) * w + x + dx
        if (degree[r] >= 3 && nodeOf[r] === -1) {
          nodeOf[r] = id
          stack.push(r)
        }
      }
    }
    xs.push(sx / n + 0.5)
    ys.push(sy / n + 0.5)
  }
  const edges: Array<PolyEdge> = []
  const used = new Uint8Array(w * h)
  const seenPairs = new Set<string>()
  const widthAt = (p: number) =>
    widthMap ? Math.max(1, widthMap[p] * 2 - 1) : 1

  const walk = (startNode: number, from: number, first: number) => {
    const pts = [xs[startNode], ys[startNode]]
    let prev = from
    let cur = first
    let wsum = 0
    let wn = 0
    for (;;) {
      if (nodeOf[cur] !== -1) {
        const end = nodeOf[cur]
        pts.push(xs[end], ys[end])
        return { end, pts, width: wn ? wsum / wn : widthAt(cur) }
      }
      used[cur] = 1
      const x = cur % w
      const y = (cur - x) / w
      pts.push(x + 0.5, y + 0.5)
      wsum += widthAt(cur)
      wn++
      let next = -1
      for (const [dx, dy] of N8) {
        if (!on(x + dx, y + dy)) continue
        const r = (y + dy) * w + x + dx
        if (r === prev || (nodeOf[r] !== -1 && nodeOf[r] === nodeOf[prev])) {
          continue
        }
        if (used[r] && nodeOf[r] === -1) continue
        next = r
        if (nodeOf[r] !== -1) break
      }
      if (next === -1) {
        // Ran into our own trail (a loop closing on itself): end on a new node here.
        const id = xs.length
        xs.push(x + 0.5)
        ys.push(y + 0.5)
        nodeOf[cur] = id
        return { end: id, pts, width: wn ? wsum / wn : 1 }
      }
      prev = cur
      cur = next
    }
  }

  for (const p of pixels) {
    if (nodeOf[p] === -1) continue
    const node = nodeOf[p]
    const x = p % w
    const y = (p - x) / w
    for (const [dx, dy] of N8) {
      if (!on(x + dx, y + dy)) continue
      const q = (y + dy) * w + x + dx
      if (nodeOf[q] === node) continue
      if (nodeOf[q] !== -1) {
        const key =
          node < nodeOf[q] ? `${node}-${nodeOf[q]}` : `${nodeOf[q]}-${node}`
        if (seenPairs.has(key)) continue
        seenPairs.add(key)
        edges.push({
          a: node,
          b: nodeOf[q],
          pts: [xs[node], ys[node], xs[nodeOf[q]], ys[nodeOf[q]]],
          width: (widthAt(p) + widthAt(q)) / 2,
        })
        continue
      }
      if (used[q]) continue
      const { end, pts, width } = walk(node, p, q)
      if (end === node && polylineLength(pts) < 8) continue
      edges.push({ a: node, b: end, pts, width })
    }
  }
  // Closed loops with no junction at all.
  for (const p of pixels) {
    if (used[p] || nodeOf[p] !== -1) continue
    const x = p % w
    const y = (p - x) / w
    const id = xs.length
    xs.push(x + 0.5)
    ys.push(y + 0.5)
    nodeOf[p] = id
    for (const [dx, dy] of N8) {
      if (!on(x + dx, y + dy)) continue
      const q = (y + dy) * w + x + dx
      if (used[q] || nodeOf[q] !== -1) continue
      const { end, pts, width } = walk(id, p, q)
      edges.push({ a: id, b: end, pts, width })
      break
    }
  }
  return splitLoops({ xs, ys, edges })
}

/** Edges that start and end on the same node get a node in the middle. */
function splitLoops(g: PolyGraph): PolyGraph {
  const edges: Array<PolyEdge> = []
  for (const e of g.edges) {
    if (e.a !== e.b) {
      edges.push(e)
      continue
    }
    const n = e.pts.length / 2
    if (n < 4) continue
    const mid = Math.floor(n / 2)
    const id = g.xs.length
    g.xs.push(e.pts[mid * 2])
    g.ys.push(e.pts[mid * 2 + 1])
    edges.push({
      a: e.a,
      b: id,
      pts: e.pts.slice(0, mid * 2 + 2),
      width: e.width,
    })
    edges.push({ a: id, b: e.b, pts: e.pts.slice(mid * 2), width: e.width })
  }
  return { xs: g.xs, ys: g.ys, edges }
}

function degrees(g: PolyGraph): Uint32Array {
  const d = new Uint32Array(g.xs.length)
  for (const e of g.edges) {
    d[e.a]++
    d[e.b]++
  }
  return d
}

/** Joins the two edges at every node with exactly two, so chains are one edge. */
function mergeDegreeTwo(g: PolyGraph): PolyGraph {
  const incident: Array<Array<number>> = g.xs.map(() => [])
  g.edges.forEach((e, i) => {
    incident[e.a].push(i)
    incident[e.b].push(i)
  })
  const alive = g.edges.map(() => true)
  const edges = g.edges.map((e) => ({ ...e, pts: e.pts }))
  for (let v = 0; v < g.xs.length; v++) {
    const inc = incident[v].filter((i) => alive[i])
    if (inc.length !== 2 || inc[0] === inc[1]) continue
    const [e1, e2] = inc.map((i) => edges[i])
    // Orient e1 to end at v and e2 to start at v.
    const p1 = e1.b === v ? e1.pts : reversePts(e1.pts)
    const s1 = e1.b === v ? e1.a : e1.b
    const p2 = e2.a === v ? e2.pts : reversePts(e2.pts)
    const s2 = e2.a === v ? e2.b : e2.a
    if (s1 === v || s2 === v) continue
    const l1 = polylineLength(p1)
    const l2 = polylineLength(p2)
    const merged: PolyEdge = {
      a: s1,
      b: s2,
      pts: p1.concat(p2.slice(2)),
      width: (e1.width * l1 + e2.width * l2) / Math.max(1e-9, l1 + l2),
    }
    alive[inc[1]] = false
    edges[inc[0]] = merged
    for (const end of [s2]) {
      const list = incident[end]
      const k = list.indexOf(inc[1])
      if (k !== -1) list[k] = inc[0]
    }
  }
  return { xs: g.xs, ys: g.ys, edges: edges.filter((_, i) => alive[i]) }
}

function reversePts(pts: Array<number>): Array<number> {
  const out = new Array<number>(pts.length)
  for (let i = 0; i < pts.length; i += 2) {
    out[pts.length - 2 - i] = pts[i]
    out[pts.length - 1 - i] = pts[i + 1]
  }
  return out
}

/** Removes dead-end branches shorter than `minLength` that hang off a junction. */
export function pruneSpurs(g: PolyGraph, minLength: number): PolyGraph {
  let cur = mergeDegreeTwo(g)
  for (let round = 0; round < 6; round++) {
    const d = degrees(cur)
    const keep = cur.edges.filter((e) => {
      const deadEnd =
        (d[e.a] === 1 && d[e.b] >= 3) || (d[e.b] === 1 && d[e.a] >= 3)
      return !(deadEnd && polylineLength(e.pts) < minLength)
    })
    if (keep.length === cur.edges.length) break
    cur = mergeDegreeTwo({ xs: cur.xs, ys: cur.ys, edges: keep })
  }
  return cur
}

/** Mask -> pruned graph in pixel coordinates (pixel centres at +0.5). */
export function traceRegion(
  img: RgbaImage,
  opts: TraceOptions,
  /**
   * A road mask computed elsewhere (1 = road, e.g. from a segmentation model), used
   * instead of `roadMask`. It has no road directions, so it is not lengthened.
   */
  given?: Uint8Array,
): PolyGraph {
  const { width: w, height: h } = img
  const dirs = new Uint8Array(w * h)
  const raw = given ?? roadMask(img, opts, dirs)
  const extend = given ? 0 : opts.extend
  const extended = extend > 0 ? extendAlong(raw, dirs, w, h, extend) : raw
  const mask = closeMask(extended, w, h, opts.closeRadius)
  removeSmallComponents(mask, w, h, opts.minArea)
  const widths = distanceToEdge(mask, w, h)
  const skel = skeletonize(mask, w, h)
  const g = pruneSpurs(extractGraph(skel, w, h, widths), opts.spurLength)
  // Undo the lengthening at dead ends, so gaps are measured between the real road ends.
  // Thinning and the line window already take ~2 px off each end, so trim that much less.
  return extend > 0 ? trimEnds(g, Math.max(0, extend - END_LOSS)) : g
}

/** Pixels a road end loses to thinning and the line window, measured on straight roads. */
const END_LOSS = 2

/** Shortens every dead end by `length` px, leaving edges too short for that alone. */
export function trimEnds(g: PolyGraph, length: number): PolyGraph {
  if (length <= 0) return g
  const d = degrees(g)
  const xs = g.xs.slice()
  const ys = g.ys.slice()
  const edges = g.edges.map((e) => {
    let pts = e.pts
    for (const atA of [true, false]) {
      const node = atA ? e.a : e.b
      if (d[node] !== 1 || polylineLength(pts) <= length + 2) continue
      const from = atA ? pts : reversePts(pts)
      const cut = cutStart(from, length)
      xs[node] = cut[0]
      ys[node] = cut[1]
      pts = atA ? cut : reversePts(cut)
    }
    return pts === e.pts ? e : { ...e, pts }
  })
  return { xs, ys, edges }
}

/** The polyline with its first `length` px removed. */
function cutStart(pts: Array<number>, length: number): Array<number> {
  let left = length
  for (let k = 2; k < pts.length; k += 2) {
    const seg = Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1])
    if (seg >= left) {
      const t = seg === 0 ? 0 : left / seg
      const x = pts[k - 2] + (pts[k] - pts[k - 2]) * t
      const y = pts[k - 1] + (pts[k + 1] - pts[k - 1]) * t
      return [x, y, ...pts.slice(k)]
    }
    left -= seg
  }
  return pts.slice(-2)
}

// ---------------------------------------------------------------------------------------
// Joining regions and bridging gaps (world coordinates)

export interface PlacedGraph {
  graph: PolyGraph
  /** World coordinates of the image's top-left corner (see regionBounds). */
  left: number
  top: number
}

interface End {
  node: number
  edge: number
  /** Unit direction pointing out of the road, past the end. */
  dx: number
  dy: number
}

function endsOf(g: PolyGraph): Array<End> {
  const d = degrees(g)
  const ends: Array<End> = []
  g.edges.forEach((e, i) => {
    for (const atA of [true, false]) {
      const node = atA ? e.a : e.b
      if (d[node] !== 1) continue
      const pts = atA ? e.pts : reversePts(e.pts)
      // Direction of the road between ~15 and ~3 px back from the end: the last few
      // pixels of a skeleton often curl, so they are left out.
      const x0 = pts[0]
      const y0 = pts[1]
      let fx = x0
      let fy = y0
      let bx = pts[pts.length - 2]
      let by = pts[pts.length - 1]
      let near = true
      for (let k = 2; k < pts.length; k += 2) {
        const back = Math.hypot(pts[k] - x0, pts[k + 1] - y0)
        if (near && back >= 3) {
          fx = pts[k]
          fy = pts[k + 1]
          near = false
        }
        if (back >= 15) {
          bx = pts[k]
          by = pts[k + 1]
          break
        }
      }
      if (near || (fx === bx && fy === by)) {
        fx = x0
        fy = y0
      }
      const len = Math.hypot(fx - bx, fy - by)
      if (len === 0) continue
      ends.push({ node, edge: i, dx: (fx - bx) / len, dy: (fy - by) / len })
    }
  })
  return ends
}

/** Adjacency lists with edge lengths, for short local searches. */
function adjacency(g: PolyGraph): Array<Array<[number, number]>> {
  const adj: Array<Array<[number, number]>> = g.xs.map(() => [])
  for (const e of g.edges) {
    const len = polylineLength(e.pts)
    adj[e.a].push([e.b, len])
    adj[e.b].push([e.a, len])
  }
  return adj
}

/** Graph distance from `from` to every node within `limit`. */
function localDistances(
  adj: Array<Array<[number, number]>>,
  from: number,
  limit: number,
): Map<number, number> {
  const dist = new Map<number, number>([[from, 0]])
  const open: Array<[number, number]> = [[0, from]]
  while (open.length > 0) {
    let bi = 0
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i
    const [d, v] = open[bi]
    open.splice(bi, 1)
    if (d > (dist.get(v) ?? Infinity)) continue
    for (const [u, len] of adj[v]) {
      const nd = d + len
      if (nd > limit || nd >= (dist.get(u) ?? Infinity)) continue
      dist.set(u, nd)
      open.push([nd, u])
    }
  }
  return dist
}

/**
 * Moves each region graph to world coordinates and merges them. Ends of different regions
 * within `borderSnap` are joined whatever their direction, since the art is cut at the
 * hex border.
 */
export function joinRegions(
  placed: Array<PlacedGraph>,
  borderSnap: number,
): PolyGraph {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const edges: Array<PolyEdge> = []
  const regionOf: Array<number> = []
  placed.forEach(({ graph, left, top }, r) => {
    const base = xs.length
    for (let i = 0; i < graph.xs.length; i++) {
      xs.push(graph.xs[i] + left)
      ys.push(graph.ys[i] + top)
      regionOf.push(r)
    }
    for (const e of graph.edges) {
      edges.push({
        a: e.a + base,
        b: e.b + base,
        pts: e.pts.map((v, i) => v + (i % 2 === 0 ? left : top)),
        width: e.width,
      })
    }
  })
  const g: PolyGraph = { xs, ys, edges }
  const ends = endsOf(g)
  const grid = new SpatialHash(borderSnap)
  ends.forEach((e, i) => grid.add(xs[e.node], ys[e.node], i))
  const pairs: Array<[number, number, number]> = []
  ends.forEach((e, i) => {
    for (const j of grid.near(xs[e.node], ys[e.node], borderSnap)) {
      if (j <= i) continue
      const f = ends[j]
      if (regionOf[e.node] === regionOf[f.node]) continue
      const d = Math.hypot(xs[e.node] - xs[f.node], ys[e.node] - ys[f.node])
      if (d <= borderSnap) pairs.push([d, i, j])
    }
  })
  pairs.sort((p, q) => p[0] - q[0])
  const taken = new Uint8Array(ends.length)
  for (const [, i, j] of pairs) {
    if (taken[i] || taken[j]) continue
    taken[i] = taken[j] = 1
    edges.push(straightEdge(g, ends[i].node, ends[j].node))
  }
  return g
}

function straightEdge(g: PolyGraph, a: number, b: number): PolyEdge {
  return { a, b, pts: [g.xs[a], g.ys[a], g.xs[b], g.ys[b]], width: 0 }
}

class SpatialHash {
  private cells = new Map<string, Array<number>>()
  constructor(private size: number) {}
  private key(cx: number, cy: number) {
    return `${cx},${cy}`
  }
  add(x: number, y: number, id: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size))
    const list = this.cells.get(k)
    if (list) list.push(id)
    else this.cells.set(k, [id])
  }
  near(x: number, y: number, radius: number): Array<number> {
    const out: Array<number> = []
    const r = Math.ceil(radius / this.size)
    const cx = Math.floor(x / this.size)
    const cy = Math.floor(y / this.size)
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const list = this.cells.get(this.key(cx + dx, cy + dy))
        if (list) out.push(...list)
      }
    }
    return out
  }
}

/** What the art shows at a world point: 0 = no art, 1 = land, 2 = water. */
export type WaterLookup = (x: number, y: number) => number

/**
 * Distances (px) to each side of a bridge deck where water is looked for. Several, so a
 * river that crosses at a slant still shows water on both sides at once.
 */
const BRIDGE_FLANKS = [4, 6, 8, 10]

/**
 * True when the straight line a -> b looks like a bridge drawn in the art: where it has
 * water on both flanks (at least 4 px of it, or 15% of its length), the line itself is land.
 */
export function looksLikeBridge(
  water: WaterLookup,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  const len = Math.hypot(bx - ax, by - ay)
  if (len === 0) return false
  const nx = -(by - ay) / len
  const ny = (bx - ax) / len
  const steps = Math.ceil(len)
  let crossing = 0
  let deck = 0
  for (let s = 0; s <= steps; s++) {
    const x = ax + ((bx - ax) * s) / steps
    const y = ay + ((by - ay) * s) / steps
    const here = water(x, y)
    if (here === 0) return false
    const wet = (sign: number) =>
      BRIDGE_FLANKS.some(
        (f) => water(x + sign * nx * f, y + sign * ny * f) === 2,
      )
    if (!wet(1) || !wet(-1)) continue
    crossing++
    if (here === 1) deck++
  }
  return crossing >= Math.max(4, 0.15 * (steps + 1)) && deck >= 0.8 * crossing
}

/**
 * Bridges gaps the tracing left: under bridges, at junctions and where the art is faint.
 * Two ends up to `maxGap` apart are joined when each points at the other within
 * `maxAngle`, or up to `maxBridge` apart over a bridge drawn in the art; an end pointing
 * at the side of another road within `maxSideGap` is joined to it. Ends already close by
 * road are left alone so no shortcuts appear.
 */
export function bridgeGaps(
  g: PolyGraph,
  opts: JoinOptions,
  water?: WaterLookup,
): PolyGraph {
  const xs = g.xs.slice()
  const ys = g.ys.slice()
  let edges = g.edges.slice()
  const ends = endsOf(g)
  const cosMax = Math.cos((opts.maxAngle * Math.PI) / 180)
  const cosBridge = Math.cos((opts.bridgeAngle * Math.PI) / 180)
  const cosSide = Math.cos((opts.sideAngle * Math.PI) / 180)
  const reach = water ? Math.max(opts.maxGap, opts.maxBridge) : opts.maxGap
  const adj = adjacency(g)
  const grid = new SpatialHash(Math.max(16, opts.maxGap))
  ends.forEach((e, i) => grid.add(xs[e.node], ys[e.node], i))

  const pairs: Array<[number, number, number]> = []
  ends.forEach((e, i) => {
    for (const j of grid.near(xs[e.node], ys[e.node], reach)) {
      if (j <= i) continue
      const f = ends[j]
      if (e.node === f.node) continue
      const vx = xs[f.node] - xs[e.node]
      const vy = ys[f.node] - ys[e.node]
      const d = Math.hypot(vx, vy)
      if (d > reach) continue
      if (d <= 2) {
        pairs.push([d, i, j])
        continue
      }
      const ca = (e.dx * vx + e.dy * vy) / d
      const cb = -(f.dx * vx + f.dy * vy) / d
      if (d <= opts.maxGap) {
        if (ca < cosMax || cb < cosMax) continue
      } else {
        if (ca < cosBridge || cb < cosBridge) continue
        const x0 = xs[e.node]
        const y0 = ys[e.node]
        if (!water || !looksLikeBridge(water, x0, y0, x0 + vx, y0 + vy)) {
          continue
        }
      }
      // Prefer straight continuations: penalise the turn at both ends.
      pairs.push([d * (3 - ca - cb), i, j])
    }
  })
  pairs.sort((p, q) => p[0] - q[0])
  const used = new Uint8Array(ends.length)
  for (const [, i, j] of pairs) {
    if (used[i] || used[j]) continue
    const a = ends[i].node
    const b = ends[j].node
    const gap = Math.hypot(xs[a] - xs[b], ys[a] - ys[b])
    const near = localDistances(adj, a, Math.max(3 * gap, 40))
    if (near.has(b)) continue
    used[i] = used[j] = 1
    edges.push(straightEdge({ xs, ys, edges }, a, b))
    const len = gap
    adj[a].push([b, len])
    adj[b].push([a, len])
  }

  // Ends that point at the side of another road.
  if (opts.maxSideGap > 0) {
    const segGrid = new SpatialHash(16)
    edges.forEach((e, ei) => {
      for (let k = 0; k + 2 < e.pts.length; k += 2) {
        segGrid.add(
          (e.pts[k] + e.pts[k + 2]) / 2,
          (e.pts[k + 1] + e.pts[k + 3]) / 2,
          ei * 65536 + k / 2,
        )
      }
    })
    const splits = new Map<
      number,
      Array<{ k: number; t: number; node: number }>
    >()
    const extra: Array<PolyEdge> = []
    ends.forEach((e, i) => {
      if (used[i]) return
      const ex = xs[e.node]
      const ey = ys[e.node]
      let best: {
        ei: number
        k: number
        t: number
        d: number
        x: number
        y: number
      } | null = null
      const sideReach = water
        ? Math.max(opts.maxSideGap, opts.maxSideBridge)
        : opts.maxSideGap
      for (const code of segGrid.near(ex, ey, sideReach + 16)) {
        const ei = Math.floor(code / 65536)
        const k = (code % 65536) * 2
        if (ei === e.edge) continue
        const pts = edges[ei].pts
        const ax = pts[k]
        const ay = pts[k + 1]
        const bx = pts[k + 2]
        const by = pts[k + 3]
        const lx = bx - ax
        const ly = by - ay
        const l2 = lx * lx + ly * ly
        const t =
          l2 === 0
            ? 0
            : Math.max(0, Math.min(1, ((ex - ax) * lx + (ey - ay) * ly) / l2))
        const px = ax + t * lx
        const py = ay + t * ly
        const d = Math.hypot(px - ex, py - ey)
        if (d < 1 || d > sideReach) continue
        const facing = (e.dx * (px - ex) + e.dy * (py - ey)) / d
        if (d <= opts.maxSideGap) {
          if (facing < cosSide) continue
        } else if (
          facing < cosBridge ||
          !looksLikeBridge(water!, ex, ey, px, py)
        ) {
          continue
        }
        if (!best || d < best.d) best = { ei, k, t, d, x: px, y: py }
      }
      if (!best) return
      const target = edges[best.ei]
      const near = localDistances(adj, e.node, Math.max(4 * best.d, 40))
      if (near.has(target.a) || near.has(target.b)) return
      const node = xs.length
      xs.push(best.x)
      ys.push(best.y)
      const list = splits.get(best.ei) ?? []
      list.push({ k: best.k, t: best.t, node })
      splits.set(best.ei, list)
      extra.push({
        a: e.node,
        b: node,
        pts: [ex, ey, best.x, best.y],
        width: 0,
      })
      used[i] = 1
    })
    edges = applySplits(edges, splits, xs, ys).concat(extra)
  }
  return planarizeBridges({ xs, ys, edges })
}

interface Split {
  /** Index into the edge's flat pts of the segment start. */
  k: number
  /** Position along that segment, 0..1. */
  t: number
  node: number
}

/** Cuts edges at new nodes placed on them. */
function applySplits(
  edges: Array<PolyEdge>,
  splits: Map<number, Array<Split>>,
  xs: Array<number>,
  ys: Array<number>,
): Array<PolyEdge> {
  const next: Array<PolyEdge> = []
  edges.forEach((e, ei) => {
    const list = splits.get(ei)
    if (!list) {
      next.push(e)
      return
    }
    list.sort((p, q) => p.k - q.k || p.t - q.t)
    let from = e.a
    let pts: Array<number> = [e.pts[0], e.pts[1]]
    let k = 0
    for (const s of list) {
      for (; k < s.k; k += 2) pts.push(e.pts[k + 2], e.pts[k + 3])
      pts.push(xs[s.node], ys[s.node])
      if (s.node !== from)
        next.push({ a: from, b: s.node, pts, width: e.width })
      from = s.node
      pts = [xs[s.node], ys[s.node]]
    }
    for (; k + 2 < e.pts.length; k += 2) pts.push(e.pts[k + 2], e.pts[k + 3])
    next.push({ a: from, b: e.b, pts, width: e.width })
  })
  return next
}

/**
 * Where a bridged gap crosses another road, both get a shared node. Without it, the two
 * arms of a crossroads the tracing lost would be joined straight across, giving two roads
 * that cross without meeting.
 */
function planarizeBridges(g: PolyGraph): PolyGraph {
  const { xs, ys, edges } = g
  const CELL = 16
  const segGrid = new SpatialHash(CELL)
  edges.forEach((e, ei) => {
    for (let k = 0; k + 2 < e.pts.length; k += 2) {
      // Register each segment at points no more than a cell apart.
      const n = Math.ceil(
        Math.hypot(e.pts[k + 2] - e.pts[k], e.pts[k + 3] - e.pts[k + 1]) / CELL,
      )
      for (let s = 0; s <= n; s++) {
        segGrid.add(
          e.pts[k] + ((e.pts[k + 2] - e.pts[k]) * s) / Math.max(1, n),
          e.pts[k + 1] + ((e.pts[k + 3] - e.pts[k + 1]) * s) / Math.max(1, n),
          ei * 65536 + k / 2,
        )
      }
    }
  })
  const isBridge = (e: PolyEdge) => e.width === 0 && e.pts.length === 4
  const splits = new Map<number, Array<Split>>()
  const addSplit = (ei: number, s: Split) => {
    const list = splits.get(ei) ?? []
    list.push(s)
    splits.set(ei, list)
  }
  edges.forEach((bridge, bi) => {
    if (!isBridge(bridge)) return
    const [ax, ay, bx, by] = bridge.pts
    const len = Math.hypot(bx - ax, by - ay)
    const seen = new Set<number>()
    const n = Math.ceil(len / CELL)
    for (let s = 0; s <= n; s++) {
      const qx = ax + ((bx - ax) * s) / Math.max(1, n)
      const qy = ay + ((by - ay) * s) / Math.max(1, n)
      for (const code of segGrid.near(qx, qy, CELL)) seen.add(code)
    }
    for (const code of seen) {
      const ei = Math.floor(code / 65536)
      const k = (code % 65536) * 2
      if (ei === bi || (isBridge(edges[ei]) && ei < bi)) continue
      const other = edges[ei]
      const shared = [other.a, other.b].some(
        (v) => v === bridge.a || v === bridge.b,
      )
      const cx = other.pts[k]
      const cy = other.pts[k + 1]
      const dx = other.pts[k + 2]
      const dy = other.pts[k + 3]
      const den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx)
      if (den === 0) continue
      const u = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den
      const v = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den
      const eps = shared ? 0.05 : 0.001
      if (u <= eps || u >= 1 - eps || v < 0 || v > 1) continue
      const node = xs.length
      xs.push(ax + (bx - ax) * u)
      ys.push(ay + (by - ay) * u)
      addSplit(bi, { k: 0, t: u, node })
      addSplit(ei, { k, t: v, node })
    }
  })
  return { xs, ys, edges: applySplits(edges, splits, xs, ys) }
}

/** Shortest stretch (px) with water on both sides that counts as a bridge (~13 m). */
export const MIN_BRIDGE_PX = 6
/** Dry samples (px) tolerated inside a bridge, for rivers crossed at a slant. */
const BRIDGE_DRY_GAP = 2

/**
 * Marks bridges: stretches of road with water on both flanks for at least `minLength` px.
 * Edges are cut where a bridge starts and ends, and the pieces over water get
 * `bridge: true`. Gap joins over dry land, ravines and narrow streams stay plain roads.
 */
export function markBridges(
  g: PolyGraph,
  water: WaterLookup,
  minLength = MIN_BRIDGE_PX,
): PolyGraph {
  const xs = g.xs.slice()
  const ys = g.ys.slice()
  const edges: Array<PolyEdge> = []
  for (const e of g.edges) {
    // Sample the polyline every pixel: segment index, position on it, spanning water?
    const samples: Array<{ k: number; t: number; arc: number; wet: boolean }> =
      []
    let arc = 0
    for (let k = 0; k + 2 < e.pts.length; k += 2) {
      const ax = e.pts[k]
      const ay = e.pts[k + 1]
      const bx = e.pts[k + 2]
      const by = e.pts[k + 3]
      const len = Math.hypot(bx - ax, by - ay)
      if (len === 0) continue
      const nx = -(by - ay) / len
      const ny = (bx - ax) / len
      const steps = Math.max(1, Math.ceil(len))
      for (let s = k === 0 ? 0 : 1; s <= steps; s++) {
        const t = s / steps
        const x = ax + (bx - ax) * t
        const y = ay + (by - ay) * t
        const flank = (sign: number) =>
          BRIDGE_FLANKS.some(
            (f) => water(x + sign * nx * f, y + sign * ny * f) === 2,
          )
        const wet = water(x, y) !== 0 && flank(1) && flank(-1)
        samples.push({ k, t, arc: arc + len * t, wet })
      }
      arc += len
    }
    // Runs of wet samples, allowing short dry gaps inside a run.
    const runs: Array<[number, number]> = []
    let start = -1
    let lastWet = -1
    samples.forEach((p, i) => {
      if (!p.wet) return
      if (start === -1 || i - lastWet > BRIDGE_DRY_GAP + 1) {
        if (start !== -1) runs.push([start, lastWet])
        start = i
      }
      lastWet = i
    })
    if (start !== -1) runs.push([start, lastWet])
    const spans = runs.filter(
      ([i, j]) => samples[j].arc - samples[i].arc >= minLength,
    )
    if (spans.length === 0) {
      edges.push(e)
      continue
    }
    // Cut points along the edge; pieces between a span's start and end are bridges.
    const total = arc
    const cutAt = (p: { k: number; t: number }): Split => {
      const node = xs.length
      xs.push(e.pts[p.k] + (e.pts[p.k + 2] - e.pts[p.k]) * p.t)
      ys.push(e.pts[p.k + 1] + (e.pts[p.k + 3] - e.pts[p.k + 1]) * p.t)
      return { k: p.k, t: p.t, node }
    }
    const cuts: Array<{ split: Split; bridgeAfter: boolean }> = []
    let firstBridge = false
    for (const [i, j] of spans) {
      const a = samples[i]
      const b = samples[j]
      if (a.arc < 1) firstBridge = true
      else cuts.push({ split: cutAt(a), bridgeAfter: true })
      if (b.arc <= total - 1) cuts.push({ split: cutAt(b), bridgeAfter: false })
    }
    const pieces = applySplits(
      [e],
      new Map([[0, cuts.map((c) => c.split)]]),
      xs,
      ys,
    )
    let bridge = firstBridge
    pieces.forEach((piece, n) => {
      if (n > 0) bridge = cuts[n - 1].bridgeAfter
      edges.push(bridge ? { ...piece, bridge: true } : piece)
    })
  }
  return { xs, ys, edges }
}

/** Drops connected networks whose total road length is below `minLength`. */
export function dropSmallNetworks(g: PolyGraph, minLength: number): PolyGraph {
  const parent = g.xs.map((_, i) => i)
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]]
      v = parent[v]
    }
    return v
  }
  for (const e of g.edges) parent[find(e.a)] = find(e.b)
  const total = new Map<number, number>()
  for (const e of g.edges) {
    const r = find(e.a)
    total.set(r, (total.get(r) ?? 0) + polylineLength(e.pts))
  }
  return {
    xs: g.xs,
    ys: g.ys,
    edges: g.edges.filter((e) => (total.get(find(e.a)) ?? 0) >= minLength),
  }
}

/** Douglas-Peucker on a flat polyline; the ends are always kept. */
export function simplifyPolyline(
  pts: Array<number>,
  tolerance: number,
): Array<number> {
  const n = pts.length / 2
  if (n <= 2) return pts.slice()
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  const stack: Array<[number, number]> = [[0, n - 1]]
  while (stack.length > 0) {
    const [i, j] = stack.pop()!
    const ax = pts[i * 2]
    const ay = pts[i * 2 + 1]
    const bx = pts[j * 2]
    const by = pts[j * 2 + 1]
    const len = Math.hypot(bx - ax, by - ay)
    let worst = -1
    let worstD = tolerance
    for (let k = i + 1; k < j; k++) {
      const px = pts[k * 2]
      const py = pts[k * 2 + 1]
      const d =
        len === 0
          ? Math.hypot(px - ax, py - ay)
          : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len
      if (d > worstD) {
        worstD = d
        worst = k
      }
    }
    if (worst !== -1) {
      keep[worst] = 1
      stack.push([i, worst], [worst, j])
    }
  }
  const out: Array<number> = []
  for (let k = 0; k < n; k++) if (keep[k]) out.push(pts[k * 2], pts[k * 2 + 1])
  return out
}

export interface TracedRoads {
  raw: RawRoads
  /** Mean traced width (px) per output edge, parallel to raw.edgesA; 0 for bridged gaps. */
  widths: Float32Array
}

/** Simplifies every polyline and flattens the graph into the road graph format. */
export function toRawRoads(
  g: PolyGraph,
  simplify: number,
  tierOf: (e: PolyEdge) => number = () => 2,
): TracedRoads {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const a: Array<number> = []
  const b: Array<number> = []
  const tiers: Array<number> = []
  const flags: Array<number> = []
  const widths: Array<number> = []
  const nodeIndex = new Map<number, number>()
  const nodeVertex = (n: number) => {
    let v = nodeIndex.get(n)
    if (v === undefined) {
      v = xs.length
      xs.push(g.xs[n])
      ys.push(g.ys[n])
      nodeIndex.set(n, v)
    }
    return v
  }
  for (const e of g.edges) {
    const pts = simplifyPolyline(e.pts, simplify)
    const tier = tierOf(e)
    let prev = nodeVertex(e.a)
    const last = nodeVertex(e.b)
    for (let k = 2; k < pts.length; k += 2) {
      let v: number
      if (k === pts.length - 2) v = last
      else {
        v = xs.length
        xs.push(pts[k])
        ys.push(pts[k + 1])
      }
      if (v !== prev) {
        a.push(prev)
        b.push(v)
        tiers.push(tier)
        flags.push((e.bridge ? EDGE_BRIDGE : 0) | (e.square ? EDGE_SQUARE : 0))
        widths.push(e.width)
      }
      prev = v
    }
  }
  return {
    raw: {
      xs: Float32Array.from(xs),
      ys: Float32Array.from(ys),
      edgesA: Uint32Array.from(a),
      edgesB: Uint32Array.from(b),
      tiers: Uint8Array.from(tiers),
      flags: Uint8Array.from(flags),
    },
    widths: Float32Array.from(widths),
  }
}

/**
 * Joins road ends that stop near a town hub (a town base) to the hub. Town squares are
 * paved and drivable, but the art draws no streets across them, so roads stop at their
 * edge and a route through town would otherwise detour. A join never crosses water.
 * Hubs are world points; the graph is in world units.
 */
export function joinSquares(
  g: PolyGraph,
  hubs: Array<[number, number]>,
  radius: number,
  water: WaterLookup,
): PolyGraph {
  if (radius <= 0 || hubs.length === 0) return g
  const xs = g.xs.slice()
  const ys = g.ys.slice()
  const edges = g.edges.slice()
  const d = degrees(g)
  const dry = (ax: number, ay: number, bx: number, by: number) => {
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay))
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps
      if (water(ax + (bx - ax) * t, ay + (by - ay) * t) !== 1) return false
    }
    return true
  }
  // Connected networks, so a hub also joins the nearest point of every network in reach:
  // otherwise a site at the hub could end up on a stray fragment instead of the main roads.
  const parent = Array.from(g.xs, (_, i) => i)
  const find = (v: number): number => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]]
    return v
  }
  for (const e of g.edges) parent[find(e.a)] = find(e.b)
  for (const [hx, hy] of hubs) {
    const targets = new Set<number>()
    const nearest = new Map<number, [number, number]>()
    for (let v = 0; v < g.xs.length; v++) {
      if (d[v] === 0) continue
      const dist = Math.hypot(g.xs[v] - hx, g.ys[v] - hy)
      if (dist > radius || !dry(g.xs[v], g.ys[v], hx, hy)) continue
      if (d[v] === 1) targets.add(v)
      const root = find(v)
      const best = nearest.get(root)
      if (!best || dist < best[1]) nearest.set(root, [v, dist])
    }
    for (const [v] of nearest.values()) targets.add(v)
    if (targets.size === 0) continue
    const hub = xs.length
    xs.push(hx)
    ys.push(hy)
    for (const v of targets) {
      edges.push({
        a: v,
        b: hub,
        pts: [g.xs[v], g.ys[v], hx, hy],
        width: 0,
        square: true,
      })
    }
  }
  return { xs, ys, edges }
}

/**
 * Region graphs -> one world road graph: border joins, bridges, town squares, clean-up,
 * flattening.
 */
export function assembleRoads(
  placed: Array<PlacedGraph>,
  opts: JoinOptions,
  water?: WaterLookup,
  tierOf?: (e: PolyEdge) => number,
  /** Town hubs (world points) for joinSquares. */
  hubs: Array<[number, number]> = [],
): TracedRoads {
  let g = joinRegions(placed, opts.borderSnap)
  g = bridgeGaps(g, opts, water)
  if (water) g = joinSquares(g, hubs, opts.squareRadius, water)
  g = dropSmallNetworks(g, opts.minNetwork)
  if (water) g = markBridges(g, water)
  return toRawRoads(g, opts.simplify, tierOf)
}

/** Serialises a road graph in the FXRD format read by parseRoads. */
export function encodeRoads(
  raw: RawRoads,
  magic: number,
  version: number,
): Uint8Array {
  const nv = raw.xs.length
  const ne = raw.edgesA.length
  const withFlags = version >= 2
  const out = new Uint8Array(16 + nv * 8 + ne * (withFlags ? 10 : 9))
  const view = new DataView(out.buffer)
  view.setUint32(0, magic, true)
  view.setUint32(4, version, true)
  view.setUint32(8, nv, true)
  view.setUint32(12, ne, true)
  let o = 16
  for (let i = 0; i < nv; i++, o += 8) {
    view.setFloat32(o, raw.xs[i], true)
    view.setFloat32(o + 4, raw.ys[i], true)
  }
  for (let i = 0; i < ne; i++, o += 8) {
    view.setUint32(o, raw.edgesA[i], true)
    view.setUint32(o + 4, raw.edgesB[i], true)
  }
  out.set(raw.tiers, o)
  if (withFlags && raw.flags) out.set(raw.flags, o + ne)
  return out
}
