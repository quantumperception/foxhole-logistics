// Which vehicles ride on a flatbed train car or a ship, by the vehicle's shippable size
// (Foxhole wiki, v1.67). Trains reuse this for flatbed cars.

import type { ShippableSize, VehicleRow } from './recipe-types'
import type { VesselType } from './vessels'

/** Anything that can carry a vehicle as cargo. */
export type Carrier = 'Flatbed Car' | VesselType

/**
 * Sizes each carrier takes. A flatbed car (BMS Longrider), a Barge and a Freighter each
 * take a Medium or Large vehicle; the Light Freighter takes none. Extra Large and
 * Unpackageable vehicles never ride.
 */
const CARRIES: Record<Carrier, ReadonlyArray<ShippableSize>> = {
  'Flatbed Car': ['Medium', 'Large'],
  Barge: ['Medium', 'Large'],
  Freighter: ['Medium', 'Large'],
  'Light Freighter': [],
}

/** The vehicle sizes the carrier takes, smallest first; empty when it takes none. */
export function carriedSizes(carrier: Carrier): ReadonlyArray<ShippableSize> {
  return CARRIES[carrier]
}

/** Whether the carrier can take this vehicle. An unknown size is never carried. */
export function canCarry(
  carrier: Carrier,
  vehicle: Pick<VehicleRow, 'shippableSize'> | null,
): boolean {
  const size = vehicle?.shippableSize ?? null
  return size !== null && CARRIES[carrier].includes(size)
}
