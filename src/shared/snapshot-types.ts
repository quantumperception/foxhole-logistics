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

export interface RegionSnapshot {
  name: string
  version: number
  lastUpdated: number
  fetchedAt: number
  /** True when the last refresh failed and this is the last good data. */
  stale: boolean
  scorchedVictoryTowns: number
  structures: Array<Structure>
}

export interface WarSummary {
  warId: string
  warNumber: number
  winner: TeamId
  conquestStartTime: number | null
  conquestEndTime: number | null
  requiredVictoryTowns: number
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
