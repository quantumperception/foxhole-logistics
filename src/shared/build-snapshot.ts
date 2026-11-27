// Pure assembly of the client snapshot from raw War API bodies.

import { regionDef } from './regions'
import { structureKey } from './structure-key'
import { assignNames } from './town-assignment'
import type {
  RegionLabel,
  RegionSnapshot,
  Snapshot,
  StaticData,
  StaticRegion,
  Structure,
  WarSummary,
} from './snapshot-types'
import type { WarApiMapData, WarApiWar } from './warapi-types'

export function toLabels(staticData: WarApiMapData | null): Array<RegionLabel> {
  if (!staticData) return []
  return staticData.mapTextItems.map((t) => ({
    text: t.text,
    x: t.x,
    y: t.y,
    major: t.mapMarkerType === 'Major',
  }))
}

export interface RegionInput {
  name: string
  dynamic: WarApiMapData
  labels: ReadonlyArray<RegionLabel>
  fetchedAt: number
  stale: boolean
}

export function buildRegionSnapshot(input: RegionInput): RegionSnapshot {
  const seen = new Set<string>()
  const structures: Array<Structure> = []
  for (const item of input.dynamic.mapItems) {
    let key = structureKey(input.name, item.iconType, item.x, item.y)
    // Two items quantizing to the same key is not expected; keep both distinguishable.
    while (seen.has(key)) key = `${key}'`
    seen.add(key)
    structures.push({
      key,
      iconType: item.iconType,
      team: item.teamId,
      x: item.x,
      y: item.y,
      flags: item.flags,
      ...assignNames(item, input.labels),
    })
  }
  return {
    name: input.name,
    version: input.dynamic.version,
    lastUpdated: input.dynamic.lastUpdated,
    fetchedAt: input.fetchedAt,
    stale: input.stale,
    scorchedVictoryTowns: input.dynamic.scorchedVictoryTowns,
    structures,
  }
}

export function toWarSummary(war: WarApiWar | null): WarSummary | null {
  if (!war) return null
  return {
    warId: war.warId,
    warNumber: war.warNumber,
    winner: war.winner,
    conquestStartTime: war.conquestStartTime,
    conquestEndTime: war.conquestEndTime,
    requiredVictoryTowns: war.requiredVictoryTowns,
  }
}

export function buildSnapshot(args: {
  shard: string
  now: number
  war: WarApiWar | null
  regions: ReadonlyArray<RegionInput>
}): Snapshot {
  const regions = args.regions.map(buildRegionSnapshot)
  return {
    schema: 1,
    shard: args.shard,
    generatedAt: args.now,
    status: regions.some((r) => r.stale) ? 'degraded' : 'ok',
    war: toWarSummary(args.war),
    regions,
  }
}

/** Changes only when the war or any region's data version changes. */
export function snapshotEtag(snapshot: Snapshot): string {
  const parts = snapshot.regions.map(
    (r) => `${r.name}:${r.version}:${r.stale ? 1 : 0}`,
  )
  const text = `${snapshot.shard}|${snapshot.war?.warId ?? 'nowar'}|${parts.join(',')}`
  // FNV-1a: small, dependency-free, good enough for cache validation.
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `"${(h >>> 0).toString(16)}-${snapshot.regions.length}"`
}

export function buildStaticData(
  regions: ReadonlyArray<{ name: string; labels: ReadonlyArray<RegionLabel> }>,
): StaticData {
  const out: Array<StaticRegion> = []
  for (const r of regions) {
    const def = regionDef(r.name)
    // A region the layout table does not know cannot be placed; skip it rather than guess.
    if (!def) continue
    out.push({
      name: r.name,
      displayName: def.displayName,
      q: def.q,
      p: def.p,
      labels: [...r.labels],
    })
  }
  return { schema: 1, regions: out }
}
