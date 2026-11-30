import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { canCarry, carriedSizes } from '#/shared/planner/shippable'
import type { RecipeData, VehicleRow } from '#/shared/planner/recipe-types'
import type { Carrier } from '#/shared/planner/shippable'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

const vehicle = (name: string): VehicleRow => {
  const v = data.vehicles.find((x) => x.name === name)
  if (!v) throw new Error(`no vehicle ${name}`)
  return v
}

const SUPER_TANK = vehicle('O-75b “Ares”')
const LIGHT_TANK = vehicle('H-5 “Hatchet”')
const ASSAULT_TANK = vehicle('85K-b “Falchion”')
const CARRIERS: Array<Carrier> = [
  'Flatbed Car',
  'Barge',
  'Freighter',
  'Light Freighter',
]

describe('vehicle sizes', () => {
  it('reads the sizes from the wiki data', () => {
    expect(SUPER_TANK.shippableSize).toBe('Unpackageable')
    expect(LIGHT_TANK.shippableSize).toBe('Medium')
    expect(ASSAULT_TANK.shippableSize).toBe('Large')
  })

  it('refuses a super tank on a Barge', () => {
    expect(canCarry('Barge', SUPER_TANK)).toBe(false)
  })

  it('allows a light tank on a Freighter', () => {
    expect(canCarry('Freighter', LIGHT_TANK)).toBe(true)
  })

  it('carries Medium and Large on a flatbed car, a Barge and a Freighter', () => {
    for (const c of ['Flatbed Car', 'Barge', 'Freighter'] as const) {
      expect(canCarry(c, LIGHT_TANK)).toBe(true)
      expect(canCarry(c, ASSAULT_TANK)).toBe(true)
      expect(canCarry(c, { shippableSize: 'Extra Large' })).toBe(false)
      expect(canCarry(c, { shippableSize: 'Unpackageable' })).toBe(false)
    }
  })

  it('has the Light Freighter refuse everything', () => {
    expect(carriedSizes('Light Freighter')).toEqual([])
    for (const v of [LIGHT_TANK, ASSAULT_TANK, SUPER_TANK]) {
      expect(canCarry('Light Freighter', v)).toBe(false)
    }
  })

  it('refuses a vehicle of unknown size', () => {
    for (const c of CARRIERS) {
      expect(canCarry(c, { shippableSize: null })).toBe(false)
      expect(canCarry(c, null)).toBe(false)
    }
  })
})
