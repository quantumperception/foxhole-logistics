import { describe, expect, it } from 'vitest'
import { FLAG_VICTORY_BASE } from '#/shared/flags'
import { regionStatus, victoryTowns, warDay } from '#/shared/war-status'
import type { RegionSnapshot, Structure } from '#/shared/snapshot-types'
import type { TeamId } from '#/shared/warapi-types'

const structure = (team: TeamId, flags: number): Structure => ({
  key: `${team}-${flags}-${Math.random()}`,
  iconType: 56,
  team,
  x: 0.5,
  y: 0.5,
  flags,
  town: null,
  locality: null,
})

describe('war status', () => {
  it('counts victory towns per side and ignores other structures', () => {
    const counts = victoryTowns([
      structure('WARDENS', FLAG_VICTORY_BASE),
      structure('WARDENS', FLAG_VICTORY_BASE | 0x08),
      structure('COLONIALS', FLAG_VICTORY_BASE),
      structure('NONE', FLAG_VICTORY_BASE),
      structure('COLONIALS', 0),
    ])
    expect(counts).toEqual({ WARDENS: 2, COLONIALS: 1, NONE: 1 })
  })

  it('summarises a region', () => {
    const region: RegionSnapshot = {
      name: 'DeadLandsHex',
      version: 3,
      lastUpdated: 1000,
      fetchedAt: 2000,
      stale: true,
      scorchedVictoryTowns: 1,
      structures: [structure('COLONIALS', FLAG_VICTORY_BASE)],
    }
    expect(regionStatus(region)).toEqual({
      victoryTowns: { WARDENS: 0, COLONIALS: 1, NONE: 0 },
      scorchedVictoryTowns: 1,
      lastUpdated: 1000,
      stale: true,
    })
  })

  it('numbers war days from 1', () => {
    const start = 1_700_000_000_000
    expect(warDay(null, start)).toBeNull()
    expect(warDay(start, start - 1)).toBeNull()
    expect(warDay(start, start)).toBe(1)
    expect(warDay(start, start + 86_400_000 * 17.5)).toBe(18)
  })
})
