import { describe, expect, it } from 'vitest'
import {
  MAX_OPTIONS,
  collapseUnusedShips,
  rankOptions,
  recommend,
  routeChoices,
} from '#/shared/planner/route-options'
import type { RouteOption } from '#/shared/planner/route-options'
import type { Vessel } from '#/shared/planner/vessels'

const option = (id: string, over: Partial<RouteOption> = {}): RouteOption => ({
  id,
  label: id,
  transportName: id,
  shipName: null,
  ok: true,
  complete: true,
  activeSec: 1000,
  elapsedSec: 1000,
  sailSec: 0,
  railSec: 0,
  loads: 1,
  enemyCoast: false,
  enemyGround: false,
  railEstimate: false,
  meetsDeadline: null,
  current: false,
  ...over,
})

describe('recommendation', () => {
  it('suggests a faster option only when it saves a minute or more', () => {
    const current = option('now', { current: true })
    expect(recommend([current, option('quick', { activeSec: 950 })])).toBeNull()
    const rec = recommend([current, option('quick', { activeSec: 900 })])
    expect(rec).toMatchObject({ optionId: 'quick', savesSec: 100 })
  })

  it('puts complete plans before faster incomplete ones', () => {
    const rec = recommend([
      option('now', { current: true, complete: false, activeSec: 500 }),
      option('whole', { activeSec: 2000 }),
    ])
    expect(rec?.optionId).toBe('whole')
    expect(rec?.reason).toContain('whole run')
  })

  it('puts meeting the deadline before speed', () => {
    const rec = recommend([
      option('now', { current: true, meetsDeadline: false, activeSec: 900 }),
      option('slow-but-on-time', { meetsDeadline: true, activeSec: 1200 }),
    ])
    expect(rec?.optionId).toBe('slow-but-on-time')
    expect(rec?.reason).toContain('deadline')
  })

  it('breaks near-ties towards safer water, then fewer loads', () => {
    const ranked = rankOptions([
      option('coast', { activeSec: 1000, enemyCoast: true }),
      option('two-loads', { activeSec: 1020, loads: 2 }),
      option('safe', { activeSec: 1040 }),
      option('slow', { activeSec: 2000 }),
    ])
    expect(ranked.map((o) => o.id)).toEqual([
      'safe',
      'two-loads',
      'coast',
      'slow',
    ])
  })

  it('suggests any route when the current plan has none', () => {
    const rec = recommend([
      option('now', { current: true, ok: false, complete: false }),
      option('by-sea', { activeSec: 3000 }),
    ])
    expect(rec?.optionId).toBe('by-sea')
  })

  it('leaves out options with no route', () => {
    expect(
      rankOptions([option('none', { ok: false }), option('fine')]).map(
        (o) => o.id,
      ),
    ).toEqual(['fine'])
  })
})

describe('route choices', () => {
  const truck = (name: string) => ({
    name,
    speed: { road: 10, offRoad: 2 },
    slots: 15,
  })
  const ship = (name: string): Vessel => ({
    name,
    type: 'Freighter',
    speed: 6,
    slots: 60,
  })

  it('tries every truck with and without ships, not the current one', () => {
    const choices = routeChoices({
      current: { transportName: 'A', shipName: 'Ship1' },
      transports: [truck('A'), truck('B')],
      ships: [ship('Ship1'), ship('Ship2')],
      seaAvailable: true,
      shipMatters: false,
    })
    expect(choices).toEqual([
      { transportName: 'A', shipName: null },
      { transportName: 'B', shipName: 'Ship1' },
      { transportName: 'B', shipName: null },
    ])
  })

  it('tries other ships when the run sails', () => {
    const choices = routeChoices({
      current: { transportName: 'A', shipName: 'Ship1' },
      transports: [truck('A')],
      ships: [ship('Ship1'), ship('Ship2')],
      seaAvailable: true,
      shipMatters: true,
    })
    expect(choices).toContainEqual({ transportName: 'A', shipName: 'Ship2' })
  })

  it('offers ships when the current plan has them turned off', () => {
    const choices = routeChoices({
      current: { transportName: 'A', shipName: null },
      transports: [truck('A')],
      ships: [ship('Ship1')],
      seaAvailable: true,
      shipMatters: false,
    })
    expect(choices).toEqual([{ transportName: 'A', shipName: 'Ship1' }])
  })

  it('stays on land without a sea graph, and caps the count', () => {
    const choices = routeChoices({
      current: { transportName: 'T0', shipName: null },
      transports: Array.from({ length: 30 }, (_, i) => truck(`T${i}`)),
      ships: [ship('Ship1')],
      seaAvailable: false,
      shipMatters: true,
    })
    expect(choices.every((c) => c.shipName === null)).toBe(true)
    expect(choices).toHaveLength(MAX_OPTIONS - 1)
  })
})

describe('collapsing ships that are never used', () => {
  it('keeps one of two identical plans, preferring the one with ships allowed', () => {
    const out = collapseUnusedShips([
      option('A|Ship', { transportName: 'A', shipName: 'Ship' }),
      option('A|land', { transportName: 'A', shipName: null, current: true }),
      option('B|Ship', { transportName: 'B', shipName: 'Ship' }),
      option('B|land', { transportName: 'B', shipName: null }),
      option('C|Ship', { transportName: 'C', shipName: 'Ship', sailSec: 300 }),
      option('C|land', { transportName: 'C', shipName: null, activeSec: 900 }),
    ])
    expect(out.map((o) => o.id)).toEqual([
      'A|land',
      'B|Ship',
      'C|Ship',
      'C|land',
    ])
    expect(out[1].label).toBe('B, by road')
  })
})
