// Raw shapes returned by the public War API.

export type TeamId = 'NONE' | 'WARDENS' | 'COLONIALS'

export interface WarApiWar {
  warId: string
  warNumber: number
  winner: TeamId
  conquestStartTime: number | null
  conquestEndTime: number | null
  resistanceStartTime: number | null
  scheduledConquestEndTime: number | null
  requiredVictoryTowns: number
  shortRequiredVictoryTowns: number
}

export interface WarApiMapItem {
  teamId: TeamId
  iconType: number
  x: number
  y: number
  flags: number
  viewDirection?: number
}

export interface WarApiTextItem {
  text: string
  x: number
  y: number
  mapMarkerType: 'Major' | 'Minor'
}

export interface WarApiMapData {
  regionId: number
  scorchedVictoryTowns: number
  mapItems: Array<WarApiMapItem>
  /** Undocumented per-side lists; always empty on the public endpoints. */
  mapItemsC?: Array<WarApiMapItem>
  mapItemsW?: Array<WarApiMapItem>
  mapTextItems: Array<WarApiTextItem>
  lastUpdated: number
  version: number
}

/** `/worldconquest/warReport/:mapName`. */
export interface WarApiWarReport {
  totalEnlistments: number
  colonialCasualties: number
  wardenCasualties: number
  dayOfWar: number
  /** Undocumented; present on live responses. */
  version?: number
}
