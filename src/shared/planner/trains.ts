// Trains the planner runs between rail stations: a BMS Black Bolt pulling flatbed cars
// (BMS Longrider). Each car takes one shippable: a shipping container of crates, or one
// packaged vehicle of a size `canCarry('Flatbed Car', ...)` accepts. Wiki figures
// (v1.67, fetched 2026-11-30) unless marked ESTIMATE.

import type { RecipeData } from './recipe-types'
import type { Faction } from './requirements'

export const LOCOMOTIVE_NAME = 'BMS Black Bolt'
export const FLATBED_CAR_NAME = 'BMS Longrider'

/** A train has at most 15 cars, locomotive included. */
export const MIN_TRAIN_CARS = 1
export const MAX_TRAIN_CARS = 14
export const DEFAULT_TRAIN_CARS = 4

/** ESTIMATE: a flatbed car's shippable is a shipping container of 60 crates. */
export const CRATES_PER_CAR = 60

/** ESTIMATE: seconds at a station before and after craning, whatever the load. */
export const STATION_BASE_SEC = 60
/** ESTIMATE: crane seconds per car loaded (or unloaded) at a station. */
export const STATION_CAR_SEC = 45

/** Black Bolt speed on rail when the recipe data has none (wiki). */
const FALLBACK_SPEED = 8

export interface Train {
  name: string
  /** Speed on rail in m/s. */
  speed: number
  cars: number
  /** Crate slots per trip: one container per car. */
  slots: number
}

export function clampCars(cars: number | null | undefined): number {
  const n = Math.round(cars ?? DEFAULT_TRAIN_CARS)
  if (!Number.isFinite(n)) return DEFAULT_TRAIN_CARS
  return Math.min(MAX_TRAIN_CARS, Math.max(MIN_TRAIN_CARS, n))
}

/** The train a faction can run with this many cars, or null when the data has no locomotive. */
export function pickTrain(
  data: RecipeData,
  faction: Faction,
  cars: number | null | undefined,
): Train | null {
  const loco = data.vehicles.find(
    (v) =>
      v.name === LOCOMOTIVE_NAME &&
      (v.faction === 'BOTH' || v.faction === faction),
  )
  if (!loco) return null
  const n = clampCars(cars)
  return {
    name: `${LOCOMOTIVE_NAME} + ${n} flatbed car${n === 1 ? '' : 's'}`,
    speed: loco.speed ?? FALLBACK_SPEED,
    cars: n,
    slots: n * CRATES_PER_CAR,
  }
}

/** Cars loaded on one trip carrying `crates` (or one vehicle). */
export function carsLoaded(
  train: Train,
  crates: number,
  vehicle: boolean,
): number {
  if (vehicle) return 1
  return Math.min(
    train.cars,
    Math.max(1, Math.ceil(Math.min(crates, train.slots) / CRATES_PER_CAR)),
  )
}

/** ESTIMATE: seconds at one station to load or unload this many cars. */
export function stationSeconds(cars: number): number {
  return STATION_BASE_SEC + STATION_CAR_SEC * cars
}
