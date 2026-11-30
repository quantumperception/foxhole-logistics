import type { TeamId } from './warapi-types'

export interface Structure {
  key: string
  iconType: number
  team: TeamId
  /** Normalized 0..1 position inside the region's bounding rectangle. */
  x: number
  y: number
  flags: number
  /** Nearest Major label: groups services. */
  town: string | null
  /** Nearest label of any kind: display name. */
  locality: string | null
}

/** A region's war report: casualties and enlistments since the war started. */
export interface RegionReport {
  totalEnlistments: number
  colonialCasualties: number
  wardenCasualties: number
  dayOfWar: number
  fetchedAt: number
}

export interface RegionSnapshot {
  name: string
  /** The War API's internal id for the region. */
  regionId: number
  version: number
  lastUpdated: number
  fetchedAt: number
  /** True when the last refresh failed and this is the last good data. */
  stale: boolean
  scorchedVictoryTowns: number
  /** Null until the region's war report has loaded once in this war. */
  report: RegionReport | null
  structures: Array<Structure>
}

export interface WarSummary {
  warId: string
  warNumber: number
  winner: TeamId
  conquestStartTime: number | null
  conquestEndTime: number | null
  resistanceStartTime: number | null
  /** Set only during a short conquest that has not reached the resistance phase. */
  scheduledConquestEndTime: number | null
  /** Static config: does not subtract scorched victory towns. */
  requiredVictoryTowns: number
  /** Victory towns that win a short conquest when its scheduled end is reached. */
  shortRequiredVictoryTowns: number
}

export interface Snapshot {
  schema: 1
  shard: string
  generatedAt: number
  status: 'ok' | 'degraded'
  war: WarSummary | null
  regions: Array<RegionSnapshot>
}

export interface RegionLabel {
  text: string
  x: number
  y: number
  major: boolean
}

export interface StaticRegion {
  name: string
  displayName: string
  q: number
  p: number
  labels: Array<RegionLabel>
}

export interface StaticData {
  schema: 1
  regions: Array<StaticRegion>
}
