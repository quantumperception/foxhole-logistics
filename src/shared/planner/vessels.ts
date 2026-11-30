// Ships the planner can sail between ports. The recipe data has no ship speeds or cargo
// rules, so they come from the Foxhole wiki (fetched 2026-11-30) and are kept here.

import type { RecipeData } from './recipe-types'
import type { Faction } from './requirements'

export type VesselType = 'Barge' | 'Freighter' | 'Light Freighter'

export interface Vessel {
  name: string
  type: VesselType
  /** Speed on water in m/s. */
  speed: number
  /** Crate slots per trip. */
  slots: number
  /** Whether it can carry a land vehicle (the delivered vehicle of a vehicle run). */
  canCarryVehicles: boolean
}

interface VesselSpec {
  speed: number
  slots: number
  canCarryVehicles: boolean
}

/**
 * Wiki figures. Barge: 15 slots plus one vehicle on deck. Freighter: 10 slots plus a hold
 * of five shippables; ESTIMATE that the hold is filled with shipping containers of 60
 * crates, like a flatbed. Light Freighter: 2 slots plus a 60 crate stockpile.
 */
const SPECS: Record<VesselType, VesselSpec> = {
  Barge: { speed: 5.5, slots: 15, canCarryVehicles: true },
  Freighter: { speed: 6.2, slots: 10 + 5 * 60, canCarryVehicles: false },
  'Light Freighter': { speed: 6.63, slots: 2 + 60, canCarryVehicles: false },
}

/** The ship a run sails when the user has not picked one. */
export const DEFAULT_VESSEL_TYPE: VesselType = 'Freighter'

/** ESTIMATE: seconds to load or unload crates at a Seaport, with its stationary crane. */
export const SEAPORT_TRANSFER_SEC = 180
/** ESTIMATE: a dock loads by mobile crane, half again as slow as a Seaport. */
export const DOCK_TRANSFER_SEC = 270

const isVesselType = (t: string): t is VesselType => t in SPECS

/** Cargo ships available to a faction, Freighter first. */
export function shipOptions(data: RecipeData, faction: Faction): Array<Vessel> {
  const out: Array<Vessel> = []
  for (const v of data.vehicles) {
    if (v.faction !== 'BOTH' && v.faction !== faction) continue
    if (!v.type || !isVesselType(v.type)) continue
    out.push({ name: v.name, type: v.type, ...SPECS[v.type] })
  }
  const rank = (v: Vessel) => (v.type === DEFAULT_VESSEL_TYPE ? 0 : 1)
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** The named ship, else the default one, else null when the data has no cargo ship. */
export function pickShip(
  data: RecipeData,
  faction: Faction,
  name: string | null | undefined,
): Vessel | null {
  const ships = shipOptions(data, faction)
  return ships.find((s) => s.name === name) ?? ships.at(0) ?? null
}
