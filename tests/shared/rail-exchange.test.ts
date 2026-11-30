import { describe, expect, it } from 'vitest'
import {
  exportRailNetwork,
  looksLikeRailNetwork,
  mergeRailNetwork,
  parseRailNetwork,
} from '#/shared/rail-exchange'
import type { PinnedSite } from '#/shared/pinned-site'
import type { RailLink } from '#/shared/rail'

const WAR = { shard: 'able', warId: 'w142' }

const site = (
  id: string,
  wx: number,
  capabilities: Array<string> = ['Rail station'],
): PinnedSite => ({
  id,
  ...WAR,
  kind: 'other',
  name: id,
  wx,
  wy: 0,
  capabilities,
  createdAt: 0,
})

const link = (
  id: string,
  from: string,
  to: string,
  points: RailLink['points'] = [],
): RailLink => ({
  id,
  ...WAR,
  from: { station: from },
  to: { station: to },
  points,
  createdAt: 0,
})

const exported = (over: {
  sites?: Array<PinnedSite>
  links?: Array<RailLink>
  destroyedBridges?: Array<{ x: number; y: number }>
}) =>
  parseRailNetwork(
    exportRailNetwork({
      ...WAR,
      sites: over.sites ?? [],
      links: over.links ?? [],
      destroyedBridges: over.destroyedBridges ?? [],
      now: 1,
    }),
    WAR,
  )

let n = 0
const newId = (prefix: string) => `${prefix}-new-${++n}`

describe('rail network exchange', () => {
  it('exports only rail stations and reads its own output back', () => {
    const text = exportRailNetwork({
      ...WAR,
      sites: [site('a', 0), site('shed', 50, ['Garage'])],
      links: [link('l1', 'a', 'b')],
      destroyedBridges: [{ x: 5, y: 5 }],
      now: 1,
    })
    expect(looksLikeRailNetwork(text)).toBe(true)
    const doc = parseRailNetwork(text, WAR)
    expect(doc.stations.map((s) => s.id)).toEqual(['a'])
    expect(doc.links).toHaveLength(1)
    expect(doc.destroyedBridges).toEqual([{ x: 5, y: 5 }])
  })

  it('refuses another war, unknown versions and other text', () => {
    const text = exportRailNetwork({
      ...WAR,
      sites: [],
      links: [],
      destroyedBridges: [],
      now: 1,
    })
    expect(() => parseRailNetwork(text, { ...WAR, warId: 'w143' })).toThrow(
      /another war/,
    )
    expect(() =>
      parseRailNetwork(text.replace('"version": 1', '"version": 2'), WAR),
    ).toThrow(/version/)
    expect(() => parseRailNetwork('hello', WAR)).toThrow(/not a rail/)
  })

  it('merges a station close to one of my sites, and adds the others', () => {
    const theirs = exported({ sites: [site('t1', 10), site('t2', 2000)] })
    const mine = [site('m1', 0, ['Garage'])]
    const plan = mergeRailNetwork(
      { sites: mine, links: [], destroyedBridges: [] },
      theirs,
      newId,
    )
    // t1 is ~21 m from m1: the same place, which becomes a rail station.
    expect(plan.mergeStations).toEqual([
      { ...mine[0], capabilities: ['Garage', 'Rail station'] },
    ])
    expect(plan.addStations.map((s) => s.id)).toEqual(['t2'])
  })

  it('lets drawn track replace my straight link, but keeps my drawn track', () => {
    const sites = [site('a', 0), site('b', 2000)]
    const theirs = exported({
      sites,
      links: [link('t', 'b', 'a', [[1000, 300]])],
    })
    const straight = link('m', 'a', 'b')
    const upgraded = mergeRailNetwork(
      { sites, links: [straight], destroyedBridges: [] },
      theirs,
      newId,
    )
    expect(upgraded.addLinks).toEqual([])
    expect(upgraded.replaceLinks).toEqual([
      { ...straight, points: [[1000, 300]] },
    ])

    const drawn = link('m', 'a', 'b', [[1000, -300]])
    const kept = mergeRailNetwork(
      { sites, links: [drawn], destroyedBridges: [] },
      theirs,
      newId,
    )
    expect(kept.replaceLinks).toEqual([])
    expect(kept.skippedLinks).toBe(1)
  })

  it('points imported links at the merged stations', () => {
    const theirs = exported({
      sites: [site('t1', 10), site('t2', 2000)],
      links: [link('l', 't1', 't2')],
    })
    const plan = mergeRailNetwork(
      { sites: [site('m1', 0)], links: [], destroyedBridges: [] },
      theirs,
      newId,
    )
    expect(plan.addLinks[0]).toMatchObject({
      from: { station: 'm1' },
      to: { station: 't2' },
    })
  })

  it('combines destroyed bridges', () => {
    const theirs = exported({
      destroyedBridges: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
      ],
    })
    const plan = mergeRailNetwork(
      { sites: [], links: [], destroyedBridges: [{ x: 3, y: 0 }] },
      theirs,
      newId,
    )
    expect(plan.addDestroyedBridges).toEqual([{ x: 500, y: 500 }])
  })
})
