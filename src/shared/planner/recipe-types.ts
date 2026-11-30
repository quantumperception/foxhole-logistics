// Shape of the recipe snapshot built by scripts/build-recipes.ts.

export type RecipeFaction = 'BOTH' | 'WARDENS' | 'COLONIALS'

export interface ItemQty {
  item: string
  qty: number
}

export interface RecipeRow {
  /** Building that runs the recipe: "Factory", "Refinery", "Small Assembly Station", ... */
  source: string
  /** Factory queue or facility upgrade the recipe needs; null when none. */
  category: string | null
  /** Per batch. For crate outputs a batch is one crate. */
  inputs: Array<ItemQty>
  /** A vehicle consumed by the recipe (variant upgrades). */
  inputVehicle: string | null
  power: number | null
  output: string
  /** Units (or crates when `crate`) produced per batch. */
  outputQty: number
  secondary: ItemQty | null
  crate: boolean
  crateCapacity: number | null
  /** Built by hammering rather than on a timer; has no timeSec. */
  hammer: boolean
  /** Seconds per batch. */
  timeSec: number | null
  faction: RecipeFaction
  mpfable: boolean
  rank: number
}

/** How a vehicle packs onto a flatbed car or a ship; Unpackageable never does. */
export type ShippableSize = 'Medium' | 'Large' | 'Extra Large' | 'Unpackageable'

export interface VehicleRow {
  name: string
  codename: string | null
  type: string | null
  faction: RecipeFaction
  /** Road speed in m/s. */
  speed: number | null
  offSpeed: number | null
  slots: number | null
  crateAmount: number | null
  techId: string | null
  buildLocation: string | null
  /** Null when the wiki gives no size. */
  shippableSize: ShippableSize | null
}

export interface RecipeData {
  source: string
  licence: string
  gameVersion: string | null
  fetchedAt: string
  recipes: Array<RecipeRow>
  vehicles: Array<VehicleRow>
}
