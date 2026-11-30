// Plans a supplies run from the command line against the captured fixtures and the local
// road graph. Useful for checking the planner without the browser.
//
//   npx tsx scripts/plan-cli.ts "Barrony Ranch" "7.62mm" 20 COLONIALS

import { existsSync, readFileSync } from 'node:fs'
import { buildSnapshot, toLabels } from '../src/shared/build-snapshot'
import { flattenSnapshot } from '../src/shared/map-model'
import {
  createPlannerCache,
  planRequest,
} from '../src/shared/planner/plan-entry'
import { buildGraph, parseRoads } from '../src/shared/planner/road-graph'
import { formatDistance, formatDuration } from '../src/shared/planner/timing'
import type { PlanSite } from '../src/shared/planner/plan-run'
import type { RecipeData } from '../src/shared/planner/recipe-types'
import type { Faction } from '../src/shared/planner/requirements'
import type { WarApiMapData, WarApiWar } from '../src/shared/warapi-types'

const [
  place = 'Barrony Ranch',
  item = '7.62mm',
  crates = '20',
  side = 'COLONIALS',
] = process.argv.slice(2)
const faction = side as Faction

const json = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T
const data = json<RecipeData>('src/shared/data/recipes.json')
const maps = json<Array<string>>('tests/fixtures/warapi/maps.json')
const dynamic = json<Record<string, WarApiMapData>>(
  'tests/fixtures/warapi/dynamic.json',
)
const statics = json<Record<string, WarApiMapData>>(
  'tests/fixtures/warapi/static.json',
)
const snapshot = buildSnapshot({
  shard: 'able',
  now: Date.now(),
  war: json<WarApiWar>('tests/fixtures/warapi/war.json'),
  regions: maps.map((name) => ({
    name,
    dynamic: dynamic[name],
    labels: toLabels(statics[name]),
    fetchedAt: Date.now(),
    stale: false,
  })),
})
const structures = flattenSnapshot(snapshot)
const destination = structures.find(
  (s) =>
    s.def.category === 'base' &&
    s.team === faction &&
    (s.locality === place || s.town === place),
)
if (!destination) throw new Error(`no ${faction} base at "${place}"`)

function loadGraph(file: string) {
  const b = readFileSync(file)
  return buildGraph(
    parseRoads(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)),
  )
}

const ROADS = 'public/map/roads.bin'
let t = performance.now()
const graph = existsSync(ROADS) ? loadGraph(ROADS) : null
const SEA = 'public/map/sea.bin'
const seaGraph = existsSync(SEA) ? loadGraph(SEA) : null
console.log(
  graph
    ? `road graph: ${graph.vertexCount} vertices (${Math.round(performance.now() - t)} ms)`
    : 'no road graph: straight-line estimates',
)

const sites = structures.map((s): PlanSite => ({
  id: s.key,
  label: `${s.def.name}, ${s.locality ?? s.town ?? s.regionDisplayName}`,
  wx: s.wx,
  wy: s.wy,
  iconType: s.iconType,
  team: s.team,
  capabilities: [],
}))

t = performance.now()
const plan = planRequest(data, createPlannerCache(graph, seaGraph), {
  goal: { kind: 'supplies', items: [{ item, crates: Number(crates) }] },
  destinationId: destination.key,
  start: null,
  faction,
  transportName: '',
  options: {
    gatherMethod: 'sledgehammer',
    allowMines: false,
    allowMpf: false,
    safeRoutesOnly: true,
    craftFromScratch: false,
    locked: [],
  },
  sites,
  blockedPoints: [],
  pickups: [],
  onHand: [],
  agingStockpiles: [],
})
console.log(`planned in ${Math.round(performance.now() - t)} ms`)
console.log(
  `ok=${plan.ok} complete=${plan.complete} active=${formatDuration(plan.totals.activeSec)} drive=${formatDuration(plan.totals.travelSec)} ${formatDistance(plan.totals.metres)}`,
)
plan.steps.forEach((s, i) => {
  const leg = plan.legs.find((l) => l.toStep === i)
  if (leg) {
    console.log(
      `      ↓ ${formatDistance(leg.metres)}, ${formatDuration(leg.travelSec)}, ${leg.loads} load(s), ${leg.path.length} points${leg.approximate ? ', approximate' : ''}${leg.sea ? `, by sea ${leg.sea.fromPort} -> ${leg.sea.toPort} (${leg.sea.ship}, sail ${formatDuration(leg.sailSec ?? 0)}, road only ${leg.sea.landOnlySec == null ? 'none' : formatDuration(leg.sea.landOnlySec)}${leg.sea.enemyCoast ? ', enemy coast' : ''})` : ''}`,
    )
  }
  console.log(`  ${i + 1}. ${s.title} @ ${s.siteLabel}`)
})
for (const m of plan.missing) console.log(`  MISSING: ${m}`)
for (const w of plan.warnings) console.log(`  note: ${w}`)
if (plan.options) {
  console.log(`route options (${plan.comparison}):`)
  for (const o of plan.options) {
    const flags = [
      o.current ? 'current' : '',
      plan.recommendation?.optionId === o.id ? 'RECOMMENDED' : '',
      o.ok ? '' : 'no route',
      o.ok && !o.complete ? 'incomplete' : '',
      o.enemyCoast ? 'enemy coast' : '',
    ].filter(Boolean)
    console.log(
      `  ${o.label.padEnd(48)} ${o.ok ? formatDuration(o.activeSec).padStart(12) : '-'.padStart(12)}  ${flags.join(', ')}`,
    )
  }
}
if (plan.recommendation)
  console.log(`recommendation: ${plan.recommendation.reason}`)
if (plan.unsafeInfo) {
  console.log(
    `with enemy ground allowed: ${formatDuration(plan.unsafeInfo.activeSec)}`,
  )
}
