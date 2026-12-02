// Self-delivery: once the delivered vehicle exists it moves the run itself, so no truck
// goes with it. A land vehicle drives on roads, carrying the rest of the cargo in its own
// slots; a ship sails over the water grid from where it is built. Ships always sail
// themselves; for land vehicles it is the user's choice.

import { vehicleCategory } from './vehicle-options'
import { isVesselType, vesselSpec } from './vessels'
import type { VehicleRow } from './recipe-types'
import type { SpeedProfile } from './road-graph'

/**
 * ESTIMATE: speed on water of a ship the data and the wiki table give no speed for
 * (gunboats, submarines, large ships). The Barge's, the slowest cargo ship.
 */
export const SHIP_SPEED_ESTIMATE = 5.5

export type SelfDelivery =
  | {
      mode: 'drive'
      vehicle: string
      speed: SpeedProfile
      /** Crate slots it carries; 0 when it has none. */
      slots: number
    }
  | {
      mode: 'sail'
      vehicle: string
      /** Speed on water in m/s. */
      speed: number
      slots: number
      /** The speed is SHIP_SPEED_ESTIMATE rather than a wiki figure. */
      speedEstimate: boolean
    }

/** How the vehicle moves itself, or null when it cannot (trains, aircraft, no speed). */
export function selfDelivery(
  vehicle: Pick<VehicleRow, 'name' | 'type' | 'speed' | 'offSpeed' | 'slots'>,
): SelfDelivery | null {
  if (vehicleCategory(vehicle.type) === 'Naval') {
    const spec =
      vehicle.type && isVesselType(vehicle.type)
        ? vesselSpec(vehicle.type)
        : null
    return {
      mode: 'sail',
      vehicle: vehicle.name,
      speed: spec?.speed ?? SHIP_SPEED_ESTIMATE,
      slots: spec?.slots ?? vehicle.slots ?? 0,
      speedEstimate: spec === null,
    }
  }
  // Trains have a road speed in the data but no off-road one: they never leave the rails.
  if (!vehicle.speed || !vehicle.offSpeed) return null
  return {
    mode: 'drive',
    vehicle: vehicle.name,
    speed: { road: vehicle.speed, offRoad: vehicle.offSpeed },
    slots: vehicle.slots ?? 0,
  }
}

/**
 * The self-delivery a run uses: ships always sail themselves, land vehicles only when the
 * user asks. Null for supplies runs and vehicles that cannot move themselves.
 */
export function runSelfDelivery(
  vehicle: Parameters<typeof selfDelivery>[0] | null,
  asked: boolean,
): SelfDelivery | null {
  const own = vehicle ? selfDelivery(vehicle) : null
  if (!own) return null
  return own.mode === 'sail' || asked ? own : null
}
