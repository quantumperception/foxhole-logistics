import { describe, expect, it } from 'vitest'
import { fixtures } from '../fixtures/load'
import { FLAG_SCORCHED, FLAG_VICTORY_BASE } from '#/shared/flags'
import {
  formatRemaining,
  regionStatus,
  victoryTarget,
  victoryTowns,
  warDay,
  warTotals,
} from '#/shared/war-status'
import type {
  RegionReport,
  RegionSnapshot,
  Structure,
} from '#/shared/snapshot-types'
import type { TeamId } from '#/shared/warapi-types'

const report = (wardens: number, colonials: number): RegionReport => ({
  totalEnlistments: 50,
  wardenCasualties: wardens,
  colonialCasualties: colonials,
  dayOfWar: 5,
  fetchedAt: 1,
})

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
      regionId: 7,
      version: 3,
      lastUpdated: 1000,
      fetchedAt: 2000,
      stale: true,
      scorchedVictoryTowns: 1,
      report: report(12, 9),
      structures: [structure('COLONIALS', FLAG_VICTORY_BASE)],
    }
    expect(regionStatus(region)).toEqual({
      victoryTowns: { WARDENS: 0, COLONIALS: 1, NONE: 0 },
      scorchedVictoryTowns: 1,
      report: report(12, 9),
      lastUpdated: 1000,
      stale: true,
    })
  })

  it('lowers the victory target by one per scorched victory town', () => {
    const war = { requiredVictoryTowns: 34 }
    expect(victoryTarget(war, [])).toEqual({ required: 34, scorched: 0 })
    expect(
      victoryTarget(war, [
        { scorchedVictoryTowns: 2 },
        { scorchedVictoryTowns: 0 },
        { scorchedVictoryTowns: 1 },
      ]),
    ).toEqual({ required: 31, scorched: 3 })
    expect(
      victoryTarget({ requiredVictoryTowns: 1 }, [{ scorchedVictoryTowns: 5 }]),
    ).toEqual({ required: 0, scorched: 5 })
  })

  it('reads the same scorched count from the region field as from the flags', () => {
    // The War API README defines a scorched victory town by its two flags; the live
    // per-region counter must agree, since victoryTarget relies on it.
    const both = FLAG_VICTORY_BASE | FLAG_SCORCHED
    for (const name of fixtures.maps) {
      const region = fixtures.dynamic[name]
      const flagged = region.mapItems.filter(
        (item) => (item.flags & both) === both,
      ).length
      expect([name, region.scorchedVictoryTowns]).toEqual([name, flagged])
    }
  })

  it('sums war reports over the regions that have one', () => {
    expect(warTotals([{ report: null }])).toBeNull()
    expect(
      warTotals([
        { report: report(100, 80) },
        { report: null },
        { report: report(5, 7) },
      ]),
    ).toEqual({
      enlistments: 100,
      casualties: { WARDENS: 105, COLONIALS: 87 },
      regionsReported: 2,
    })
  })

  it('formats the time left until a deadline', () => {
    const now = 1_700_000_000_000
    const min = 60_000
    expect(formatRemaining(now - 1, now)).toBe('now')
    expect(formatRemaining(now + 1, now)).toBe('1 min')
    expect(formatRemaining(now + 45 * min, now)).toBe('45 min')
    expect(formatRemaining(now + 60 * min, now)).toBe('1 h')
    expect(formatRemaining(now + 320 * min, now)).toBe('5 h 20 min')
    expect(formatRemaining(now + 2 * 1440 * min, now)).toBe('2 d')
    expect(formatRemaining(now + (3 * 1440 + 4 * 60 + 30) * min, now)).toBe(
      '3 d 4 h',
    )
  })

  it('numbers war days from 1', () => {
    const start = 1_700_000_000_000
    expect(warDay(null, start)).toBeNull()
    expect(warDay(start, start - 1)).toBeNull()
    expect(warDay(start, start)).toBe(1)
    expect(warDay(start, start + 86_400_000 * 17.5)).toBe(18)
  })
})
