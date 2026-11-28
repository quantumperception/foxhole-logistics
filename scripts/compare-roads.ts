// Measures the art-traced road graph against the LogiWaze reference. LOCAL ONLY: it needs
// the unlicensed LogiWaze data in .data-cache/ (see scripts/road-sources.ts).
//
//   npx tsx scripts/compare-roads.ts [--tiers] [--pairs 200] [--seed 1]
//                                    [--set minContrast=26 --set maxGap=19 ...]
//
// Routes seeded pairs of town bases (from the captured War API fixtures) through
// router.ts on both graphs. The bar, over pairs LogiWaze can route:
//   - the traced graph routes >= 95% of them,
//   - median absolute travel-time error <= 20%,
//   - >= 90% of pairs within 40%.
// Exits non-zero when the bar is missed.
//
// --tiers also benchmarks a width-based tier guess (wide traced roads paved, narrow ones
// mud) against all-dirt.

import { existsSync, readFileSync } from 'node:fs'
import { buildSnapshot, toLabels } from '../src/shared/build-snapshot'
import { METRES_PER_UNIT, insideHex, toRegion } from '../src/shared/hex-layout'
import { flattenSnapshot } from '../src/shared/map-model'
import { buildGraph, nearestVertex } from '../src/shared/planner/road-graph'
import { Router, travelSeconds } from '../src/shared/planner/router'
import { DEFAULT_JOIN, DEFAULT_TRACE } from '../src/shared/planner/road-trace'
import {
  artRoads,
  logiwazeRoads,
  readRoads,
  traceRegions,
} from './road-sources'
import type { MapStructure } from '../src/shared/map-model'
import type { RawRoads, SpeedProfile } from '../src/shared/planner/road-graph'
import type {
  JoinOptions,
  TraceOptions,
} from '../src/shared/planner/road-trace'
import type { WarApiMapData, WarApiWar } from '../src/shared/warapi-types'

const BAR = { connectivity: 0.95, medianError: 0.2, within40: 0.9 }
/** A loaded truck; only the ratio of road to off-road speed matters for the error. */
const SPEED: SpeedProfile = { road: 10, offRoad: 5 }
/** Pairs are drawn between bases this far apart (world units): ~0.6 to ~5.5 km. */
const MIN_PAIR = 300
const MAX_PAIR = 2600

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(name)
const value = (name: string, fallback: number) => {
  const i = argv.indexOf(name)
  return i === -1 ? fallback : Number(argv[i + 1])
}
const trace: TraceOptions = { ...DEFAULT_TRACE }
const join: JoinOptions = { ...DEFAULT_JOIN }
argv.forEach((a, i) => {
  if (a !== '--set') return
  const [key, raw] = argv[i + 1].split('=')
  const parsed = JSON.parse(raw) as never
  if (key in trace) (trace as unknown as Record<string, unknown>)[key] = parsed
  else if (key in join)
    (join as unknown as Record<string, unknown>)[key] = parsed
  else throw new Error(`unknown option ${key}`)
})

// --- Sites ------------------------------------------------------------------------------

const json = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T
const maps = json<Array<string>>('tests/fixtures/warapi/maps.json')
const dynamic = json<Record<string, WarApiMapData>>(
  'tests/fixtures/warapi/dynamic.json',
)
const statics = json<Record<string, WarApiMapData>>(
  'tests/fixtures/warapi/static.json',
)
const snapshot = buildSnapshot({
  shard: 'able',
  now: 0,
  war: json<WarApiWar>('tests/fixtures/warapi/war.json'),
  regions: maps.map((name) => ({
    name,
    dynamic: dynamic[name],
    labels: toLabels(statics[name]),
    fetchedAt: 0,
    stale: false,
  })),
})
const bases = flattenSnapshot(snapshot).filter((s) => s.def.category === 'base')

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const random = mulberry32(value('--seed', 1))
const pairs: Array<[MapStructure, MapStructure]> = []
const wanted = value('--pairs', 200)
while (pairs.length < wanted) {
  const a = bases[Math.floor(random() * bases.length)]
  const b = bases[Math.floor(random() * bases.length)]
  const d = Math.hypot(a.wx - b.wx, a.wy - b.wy)
  if (a === b || d < MIN_PAIR || d > MAX_PAIR) continue
  pairs.push([a, b])
}

// --- Graphs -----------------------------------------------------------------------------

const REFERENCE = '.data-cache/logiwaze-roads.bin'
const reference = existsSync(REFERENCE)
  ? await readRoads(REFERENCE)
  : await logiwazeRoads(console.log)
let t = performance.now()
const tracedRegions = await traceRegions(trace)
const { regions } = tracedRegions
const traced = artRoads(tracedRegions, join)
console.log(
  `traced graph: ${traced.raw.xs.length} vertices, ${traced.raw.edgesA.length} edges (${Math.round(performance.now() - t)} ms)`,
)

function times(raw: RawRoads): Array<number> {
  const router = new Router(buildGraph(raw))
  for (const s of bases) router.add(s.key, s.wx, s.wy)
  return pairs.map(([a, b]) => {
    const cost = router.cost(a.key, b.key)
    return cost.approximate ? Infinity : travelSeconds(cost, SPEED)
  })
}

interface Score {
  routable: number
  connectivity: number
  medianError: number
  within40: number
  bias: number
  /** Share of routable pairs where the traced route is over 30% faster: likely shortcuts. */
  faster: number
  errors: Array<number>
}

function score(ref: Array<number>, got: Array<number>): Score {
  const errors: Array<number> = []
  const signed: Array<number> = []
  let routable = 0
  let connected = 0
  ref.forEach((r, i) => {
    errors.push(NaN)
    if (!Number.isFinite(r)) return
    routable++
    if (!Number.isFinite(got[i])) return
    connected++
    errors[i] = Math.abs(got[i] - r) / r
    signed.push((got[i] - r) / r)
  })
  const finite = errors.filter((e) => Number.isFinite(e)).sort((x, y) => x - y)
  const median = (v: Array<number>) =>
    v.length === 0 ? NaN : v[Math.floor(v.length / 2)]
  return {
    routable,
    connectivity: connected / routable,
    medianError: median(finite),
    // Unroutable pairs count as misses here too.
    within40: finite.filter((e) => e <= 0.4).length / routable,
    bias: median(signed.sort((x, y) => x - y)),
    faster: signed.filter((e) => e < -0.3).length / routable,
    errors,
  }
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
t = performance.now()
const refTimes = times(reference)
const artTimes = times(traced.raw)
const s = score(refTimes, artTimes)
console.log(`routed in ${Math.round(performance.now() - t)} ms`)
console.log(
  `pairs: ${pairs.length}, LogiWaze-routable: ${s.routable}\n` +
    `connectivity: ${pct(s.connectivity)} (bar ${pct(BAR.connectivity)})\n` +
    `median |error|: ${pct(s.medianError)} (bar <= ${pct(BAR.medianError)})\n` +
    `within 40%: ${pct(s.within40)} (bar ${pct(BAR.within40)})\n` +
    `median signed error: ${pct(s.bias)}\n` +
    `traced over 30% faster (likely shortcuts): ${pct(s.faster)}`,
)

// Worst pairs and regions, to guide tuning.
const worst = pairs
  .map((p, i) => ({ p, i, e: s.errors[i] }))
  .filter((x) => Number.isFinite(refTimes[x.i]))
  .sort(
    (x, y) =>
      (Number.isFinite(y.e) ? y.e : -1) - (Number.isFinite(x.e) ? x.e : -1),
  )
  .slice(0, 12)
console.log('worst pairs:')
for (const { p, i, e } of worst) {
  const km =
    (Math.hypot(p[0].wx - p[1].wx, p[0].wy - p[1].wy) * METRES_PER_UNIT) / 1000
  console.log(
    `  ${Number.isFinite(e) ? pct(e).padStart(7) : ' no route'}  ${p[0].region} (${Math.round(p[0].wx)},${Math.round(p[0].wy)}) -> ${p[1].region} (${Math.round(p[1].wx)},${Math.round(p[1].wy)})  ${km.toFixed(1)} km, ref ${Math.round(refTimes[i])} s, traced ${Math.round(artTimes[i])} s`,
  )
}
const regionMisses = new Map<string, number>()
pairs.forEach(([a, b], i) => {
  if (!Number.isFinite(refTimes[i])) return
  if (Number.isFinite(s.errors[i]) && s.errors[i] <= 0.4) return
  for (const r of new Set([a.region, b.region])) {
    regionMisses.set(r, (regionMisses.get(r) ?? 0) + 1)
  }
})
console.log(
  'regions in missed pairs: ' +
    [...regionMisses]
      .sort((x, y) => y[1] - x[1])
      .slice(0, 10)
      .map(([r, n]) => `${r} ${n}`)
      .join(', '),
)

if (flag('--breaks')) {
  // Walk the reference route of every pair the traced graph misses (no route or off by
  // more than 40%) and report the first spot where the traced roads need a long detour
  // between two nearby points of that route: a missing link.
  const g = buildGraph(traced.raw)
  const refRouter = new Router(buildGraph(reference))
  for (const b of bases) refRouter.add(b.key, b.wx, b.wy)
  /** Road distance (world units) from u to v, or Infinity beyond `limit`. */
  const within = (u: number, v: number, limit: number) => {
    const dist = new Map<number, number>([[u, 0]])
    const open: Array<[number, number]> = [[0, u]]
    while (open.length > 0) {
      let bi = 0
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[bi][0]) bi = k
      const [d, x] = open.splice(bi, 1)[0]
      if (x === v) return d
      if (d > (dist.get(x) ?? Infinity)) continue
      for (let k = g.adjStart[x]; k < g.adjStart[x + 1]; k++) {
        const nd = d + g.adjLen[k] / METRES_PER_UNIT
        const y = g.adj[k]
        if (nd > limit || nd >= (dist.get(y) ?? Infinity)) continue
        dist.set(y, nd)
        open.push([nd, y])
      }
    }
    return Infinity
  }
  const local = (x: number, y: number) => {
    const r = regions.find((p) => {
      const l = toRegion(p.region, { x, y })
      return insideHex(l.x, l.y)
    })
    return r
      ? `${r.region.apiName},${Math.round(x - r.left)},${Math.round(y - r.top)}`
      : `?,${Math.round(x)},${Math.round(y)}`
  }
  const gaps: Array<string> = []
  pairs.forEach(([a, b], i) => {
    if (!Number.isFinite(refTimes[i])) return
    if (Number.isFinite(s.errors[i]) && s.errors[i] <= 0.4) return
    const route = refRouter.path(a.key, b.key).points
    // Resample the route every 10 units.
    const pts: Array<[number, number]> = []
    for (let k = 1; k < route.length; k++) {
      const [x0, y0] = route[k - 1]
      const [x1, y1] = route[k]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 10))
      for (let step = 0; step < n; step++) {
        pts.push([x0 + ((x1 - x0) * step) / n, y0 + ((y1 - y0) * step) / n])
      }
    }
    let prev = -1
    let px = 0
    let py = 0
    for (const [x, y] of pts.slice(3, -3)) {
      const v = nearestVertex(g, x, y, 10)
      if (v === -1) continue
      if (prev !== -1 && v !== prev) {
        const straight = Math.hypot(x - px, y - py)
        if (within(prev, v, 3 * straight + 40) === Infinity) {
          gaps.push(
            `${local(px, py)} -> ${local(x, y)} (${Math.round(straight)} px)`,
          )
          return
        }
      }
      prev = v
      px = x
      py = y
    }
  })
  console.log(
    `\nfirst missing link along the reference route (${gaps.length}):`,
  )
  for (const gap of gaps.sort()) console.log(`  ${gap}`)
}

if (flag('--tiers')) {
  // Width of traced edges against the tier of the nearest reference edge.
  const refGraph = buildGraph(reference)
  const byTier = new Map<number, Array<number>>()
  const { raw, widths } = traced
  for (let e = 0; e < raw.edgesA.length; e++) {
    if (widths[e] === 0) continue
    const mx = (raw.xs[raw.edgesA[e]] + raw.xs[raw.edgesB[e]]) / 2
    const my = (raw.ys[raw.edgesA[e]] + raw.ys[raw.edgesB[e]]) / 2
    let best = Infinity
    let tier = 0
    const cx = Math.floor(mx / refGraph.cellSize)
    const cy = Math.floor(my / refGraph.cellSize)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = refGraph.cells.get(
          (cx + dx + 32768) * 65536 + (cy + dy + 32768),
        )
        for (const v of list ?? []) {
          const d = Math.hypot(refGraph.xs[v] - mx, refGraph.ys[v] - my)
          if (d < best) {
            best = d
            tier = refGraph.adjTier[refGraph.adjStart[v]]
          }
        }
      }
    }
    if (best > 6) continue
    const list = byTier.get(tier) ?? []
    list.push(widths[e])
    byTier.set(tier, list)
  }
  console.log('\ntraced width (px) by reference tier:')
  for (const [tier, list] of [...byTier].sort((x, y) => x[0] - y[0])) {
    list.sort((x, y) => x - y)
    const q = (f: number) => list[Math.floor(f * (list.length - 1))].toFixed(2)
    console.log(
      `  tier ${tier}: n=${list.length} p25 ${q(0.25)} median ${q(0.5)} p75 ${q(0.75)}`,
    )
  }
  const variants: Array<[string, (w: number) => number]> = [
    ['all dirt', () => 2],
    ['paved if width >= 6', (w) => (w >= 6 ? 3 : 2)],
    ['paved >= 6, mud < 4', (w) => (w >= 6 ? 3 : w > 0 && w < 4 ? 1 : 2)],
    ['paved >= 7, mud < 3.5', (w) => (w >= 7 ? 3 : w > 0 && w < 3.5 ? 1 : 2)],
  ]
  console.log('\ntier heuristics:')
  for (const [name, tierOf] of variants) {
    const tiers = Uint8Array.from(widths, (w) => (w === 0 ? 2 : tierOf(w)))
    const v = score(refTimes, times({ ...raw, tiers }))
    console.log(
      `  ${name.padEnd(24)} median ${pct(v.medianError)}, within 40% ${pct(v.within40)}, bias ${pct(v.bias)}`,
    )
  }
}

// --- Line agreement ---------------------------------------------------------------------
// Recall: share of reference road length with a traced road within RECALL_PX.
// Precision: share of traced road length with a reference road within PRECISION_PX, i.e.
// 1 - false roads. Regions where the reference has little to do with the current art
// (recall < STALE) are left out: there LogiWaze is out of date, not the tracing wrong.
const RECALL_PX = 5
const PRECISION_PX = 6
const STALE = 0.4

function rasterise(raw: RawRoads): Set<number> {
  const cells = new Set<number>()
  for (let e = 0; e < raw.edgesA.length; e++) {
    const a = raw.edgesA[e]
    const b = raw.edgesB[e]
    const n = Math.ceil(
      Math.hypot(raw.xs[b] - raw.xs[a], raw.ys[b] - raw.ys[a]),
    )
    for (let k = 0; k <= n; k++) {
      const x = raw.xs[a] + ((raw.xs[b] - raw.xs[a]) * k) / Math.max(1, n)
      const y = raw.ys[a] + ((raw.ys[b] - raw.ys[a]) * k) / Math.max(1, n)
      cells.add((Math.round(x) + 50000) * 100000 + Math.round(y) + 50000)
    }
  }
  return cells
}

function near(cells: Set<number>, x: number, y: number, r: number): boolean {
  const cx = Math.round(x)
  const cy = Math.round(y)
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      if (dx * dx + dy * dy > r * r) continue
      if (cells.has((cx + dx + 50000) * 100000 + cy + dy + 50000)) return true
    }
  }
  return false
}

/** Per region: [length of `from` near `to`, total length of `from`]. */
function agreement(
  from: RawRoads,
  to: Set<number>,
  r: number,
): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>()
  for (let e = 0; e < from.edgesA.length; e++) {
    const a = from.edgesA[e]
    const b = from.edgesB[e]
    const mx = (from.xs[a] + from.xs[b]) / 2
    const my = (from.ys[a] + from.ys[b]) / 2
    const region = regions.find((p) => {
      const l = toRegion(p.region, { x: mx, y: my })
      return insideHex(l.x, l.y)
    })
    if (!region) continue
    const len = Math.hypot(from.xs[b] - from.xs[a], from.ys[b] - from.ys[a])
    const n = Math.max(1, Math.ceil(len / 2))
    let hit = 0
    for (let k = 0; k <= n; k++) {
      const x = from.xs[a] + ((from.xs[b] - from.xs[a]) * k) / n
      const y = from.ys[a] + ((from.ys[b] - from.ys[a]) * k) / n
      if (near(to, x, y, r)) hit++
    }
    const acc = out.get(region.region.apiName) ?? [0, 0]
    acc[0] += (len * hit) / (n + 1)
    acc[1] += len
    out.set(region.region.apiName, acc)
  }
  return out
}

const recallBy = agreement(reference, rasterise(traced.raw), RECALL_PX)
const precisionBy = agreement(traced.raw, rasterise(reference), PRECISION_PX)
const compared = [...recallBy]
  .filter(([, [hit, total]]) => total >= 1000 && hit / total >= STALE)
  .map(([name]) => name)
const sum = (m: Map<string, [number, number]>) => {
  let hit = 0
  let total = 0
  for (const name of compared) {
    const v = m.get(name)
    if (!v) continue
    hit += v[0]
    total += v[1]
  }
  return total === 0 ? 0 : hit / total
}
const share = (m: Map<string, [number, number]>, name: string) => {
  const v = m.get(name)
  return v && v[1] > 0 ? v[0] / v[1] : 0
}
console.log(
  `\nline agreement over ${compared.length} regions: recall ${pct(sum(recallBy))}, precision ${pct(sum(precisionBy))}`,
)
const byPrecision = compared
  .map(
    (name) => [name, share(precisionBy, name), share(recallBy, name)] as const,
  )
  .sort((x, y) => x[1] - y[1])
console.log(
  'lowest precision: ' +
    byPrecision
      .slice(0, flag('--regions') ? byPrecision.length : 8)
      .map(([name, p, r]) => `${name} ${pct(p)} (recall ${pct(r)})`)
      .join(', '),
)
const byRecall = [...byPrecision].sort((x, y) => x[2] - y[2])
console.log(
  'lowest recall: ' +
    byRecall
      .slice(0, flag('--regions') ? byRecall.length : 8)
      .map(([name, p, r]) => `${name} ${pct(r)} (precision ${pct(p)})`)
      .join(', '),
)

const pass =
  s.connectivity >= BAR.connectivity &&
  s.medianError <= BAR.medianError &&
  s.within40 >= BAR.within40
console.log(pass ? '\nPASS' : '\nFAIL: below the bar')
process.exit(pass ? 0 : 1)
