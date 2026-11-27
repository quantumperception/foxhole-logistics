import { describe, expect, it } from 'vitest'
import { fixtures } from '../fixtures/load'
import {
  buildRegionSnapshot,
  buildSnapshot,
  buildStaticData,
  snapshotEtag,
  toLabels,
} from '#/shared/build-snapshot'
import { decodeFlags, flagLabels } from '#/shared/flags'
import {
  REGION_H,
  REGION_W,
  insideHex,
  regionBounds,
  regionCenter,
  toRegion,
  toWorld,
  worldDistance,
} from '#/shared/hex-layout'
import { ALL_ICON_DEFS, iconDef, isKnownIcon } from '#/shared/icon-catalog'
import { applyFilter, flattenSnapshot } from '#/shared/map-model'
import {
  REGIONS,
  foldName,
  regionByDisplayName,
  regionDef,
} from '#/shared/regions'
import { anchorOf, rebindByAnchor, structureKey } from '#/shared/structure-key'
import { assignNames, townServices } from '#/shared/town-assignment'
import type { RegionInput } from '#/shared/build-snapshot'

const def = (name: string) => {
  const d = regionDef(name)
  if (!d) throw new Error(`no region ${name}`)
  return d
}

const regionInputs = (): Array<RegionInput> =>
  fixtures.maps.map((name) => ({
    name,
    dynamic: fixtures.dynamic[name],
    labels: toLabels(fixtures.statics[name]),
    fetchedAt: 1,
    stale: false,
  }))

describe('regions', () => {
  it('has a layout entry for every region the live API lists', () => {
    const missing = fixtures.maps.filter((m) => !regionDef(m))
    expect(missing).toEqual([])
    expect(REGIONS).toHaveLength(53)
  })

  it('places no two regions on the same hex', () => {
    const cells = new Set(REGIONS.map((r) => `${r.q},${r.p}`))
    expect(cells.size).toBe(REGIONS.length)
  })

  it('resolves in-game hex names, ignoring case, quotes and diacritics', () => {
    expect(regionByDisplayName('Deadlands')?.apiName).toBe('DeadLandsHex')
    expect(regionByDisplayName('The Moors')?.apiName).toBe('MooringCountyHex')
    expect(regionByDisplayName('Callahan’s Passage')?.apiName).toBe(
      'CallahansPassageHex',
    )
    expect(regionByDisplayName('loch mor')?.apiName).toBe('LochMorHex')
    expect(regionByDisplayName('Linn of Mercy')?.apiName).toBe('LinnMercyHex')
    expect(regionByDisplayName('Nowhere')).toBeUndefined()
    expect(foldName('  Ónyx ')).toBe('onyx')
  })
})

describe('hex layout', () => {
  it('centres DeadLands on the origin', () => {
    expect(regionCenter(def('DeadLandsHex'))).toEqual({ x: 0, y: 0 })
  })

  it('puts known neighbours on the correct side (y grows downward)', () => {
    const north = regionCenter(def('CallahansPassageHex'))
    const south = regionCenter(def('UmbralWildwoodHex'))
    const northEast = regionCenter(def('MarbanHollow'))
    const northWest = regionCenter(def('LinnMercyHex'))
    expect(north).toEqual({ x: 0, y: -REGION_H })
    expect(south).toEqual({ x: 0, y: REGION_H })
    expect(northEast).toEqual({ x: 0.75 * REGION_W, y: -REGION_H / 2 })
    expect(northWest).toEqual({ x: -0.75 * REGION_W, y: -REGION_H / 2 })
  })

  it('never places two regions closer than one hex spacing', () => {
    // The art is 1024x888, about 1 px taller than a perfect hexagon (886.8), so
    // diagonal neighbours sit 887.1 apart and vertical ones 888.
    const spacing = Math.hypot(0.75 * REGION_W, REGION_H / 2)
    for (const a of REGIONS) {
      for (const b of REGIONS) {
        if (a === b) continue
        const d = worldDistance(regionCenter(a), regionCenter(b))
        expect(d).toBeGreaterThanOrEqual(spacing - 1e-6)
      }
    }
  })

  it('round-trips normalized and world coordinates', () => {
    const r = def('TerminusHex')
    const w = toWorld(r, 0.4577449, 0.6644695)
    const back = toRegion(r, w)
    expect(back.x).toBeCloseTo(0.4577449, 9)
    expect(back.y).toBeCloseTo(0.6644695, 9)
    const [left, top, right, bottom] = regionBounds(r)
    expect(right - left).toBe(REGION_W)
    expect(bottom - top).toBe(REGION_H)
  })

  it('knows the hex shape inside the bounding rectangle', () => {
    expect(insideHex(0.5, 0.5)).toBe(true)
    expect(insideHex(0.01, 0.5)).toBe(true)
    expect(insideHex(0.01, 0.01)).toBe(false)
    expect(insideHex(0.99, 0.99)).toBe(false)
    expect(insideHex(0.5, 0.01)).toBe(true)
  })

  it('keeps every live structure inside its hex', () => {
    let outside = 0
    for (const name of fixtures.maps) {
      for (const item of fixtures.dynamic[name].mapItems) {
        if (!insideHex(item.x, item.y)) outside++
      }
    }
    expect(outside).toBe(0)
  })
})

describe('flags', () => {
  it('decodes every documented bit', () => {
    expect(decodeFlags(0x01).victory).toBe(true)
    expect(decodeFlags(0x04).buildSite).toBe(true)
    expect(decodeFlags(0x10).scorched).toBe(true)
    expect(decodeFlags(0x20).townClaimed).toBe(true)
    expect(flagLabels(0x11)).toEqual(['Victory base', 'Scorched'])
  })

  it('preserves undocumented bits without labelling them', () => {
    // 0x29 is seen on live data: victory + claimed + unknown 0x08.
    const f = decodeFlags(0x29)
    expect(f.victory).toBe(true)
    expect(f.townClaimed).toBe(true)
    expect(f.unknownBits).toBe(0x08)
    expect(flagLabels(0x08)).toEqual([])
  })
})

describe('icon catalog', () => {
  it('degrades unknown types instead of throwing', () => {
    const d = iconDef(97)
    expect(d.name).toBe('Unknown structure (97)')
    expect(d.iconFile).toBe('Unknown')
    expect(isKnownIcon(97)).toBe(false)
  })

  it('collapses town base tiers into one family', () => {
    expect(iconDef(56).family).toBe('townbase')
    expect(iconDef(58).family).toBe('townbase')
    expect(iconDef(33).family).not.toBe(iconDef(52).family)
  })

  it('gives every entry an icon file and a unique type', () => {
    expect(ALL_ICON_DEFS.every((d) => d.iconFile.length > 0)).toBe(true)
    expect(new Set(ALL_ICON_DEFS.map((d) => d.iconType)).size).toBe(
      ALL_ICON_DEFS.length,
    )
  })
})

describe('town assignment', () => {
  it('names a structure by its nearest labels', () => {
    const labels = toLabels(fixtures.statics.TerminusHex)
    const seaport = fixtures.dynamic.TerminusHex.mapItems.find(
      (i) => i.iconType === 52,
    )
    expect(seaport).toBeDefined()
    const names = assignNames(seaport!, labels)
    expect(names.town).not.toBeNull()
    expect(names.locality).not.toBeNull()
    const major = labels.filter((l) => l.major).map((l) => l.text)
    expect(major).toContain(names.town)
  })

  it('returns nulls when a region has no labels', () => {
    expect(assignNames({ x: 0.5, y: 0.5 }, [])).toEqual({
      town: null,
      locality: null,
    })
  })

  it('lists the services of a town with counts', () => {
    const snap = buildRegionSnapshot(
      regionInputs().find((r) => r.name === 'TerminusHex')!,
    )
    const withFactory = snap.structures.find((s) => s.iconType === 34)
    if (!withFactory) return
    const services = townServices(snap.structures, withFactory.town)
    expect(services.map((s) => s.label)).toContain('Factory')
    expect(townServices(snap.structures, null)).toEqual([])
  })
})

describe('structure key', () => {
  it('is unique across every live structure', () => {
    const keys = new Set<string>()
    let total = 0
    for (const name of fixtures.maps) {
      for (const i of fixtures.dynamic[name].mapItems) {
        keys.add(structureKey(name, i.iconType, i.x, i.y))
        total++
      }
    }
    expect(total).toBeGreaterThan(2000)
    expect(keys.size).toBe(total)
  })

  it('does not change when a town base changes tier', () => {
    expect(structureKey('R', 56, 0.5, 0.5)).toBe(
      structureKey('R', 58, 0.5, 0.5),
    )
  })

  it('rebinds to a nudged structure of the same family only', () => {
    const anchor = anchorOf('R', 56, 0.5, 0.5)
    const moved = { key: 'a', iconType: 57, x: 0.5005, y: 0.5 }
    const other = { key: 'b', iconType: 33, x: 0.5, y: 0.5 }
    const far = { key: 'c', iconType: 56, x: 0.6, y: 0.5 }
    expect(rebindByAnchor(anchor, [other, far, moved])?.key).toBe('a')
    expect(rebindByAnchor(anchor, [other, far])).toBeNull()
  })
})

describe('snapshot', () => {
  it('builds every region and stays ok when nothing is stale', () => {
    const snap = buildSnapshot({
      shard: 'able',
      now: 5,
      war: fixtures.war,
      regions: regionInputs(),
    })
    expect(snap.status).toBe('ok')
    expect(snap.regions).toHaveLength(fixtures.maps.length)
    expect(snap.war?.warNumber).toBe(fixtures.war.warNumber)
  })

  it('keeps a stale region and reports degraded', () => {
    const inputs = regionInputs()
    inputs[0] = { ...inputs[0], stale: true }
    const snap = buildSnapshot({
      shard: 'able',
      now: 5,
      war: fixtures.war,
      regions: inputs,
    })
    expect(snap.status).toBe('degraded')
    expect(snap.regions[0].structures.length).toBe(
      inputs[0].dynamic.mapItems.length,
    )
  })

  it('changes its ETag only when a version, staleness or the war changes', () => {
    const base = { shard: 'able', now: 5, war: fixtures.war }
    const a = buildSnapshot({ ...base, regions: regionInputs() })
    const b = buildSnapshot({ ...base, now: 999, regions: regionInputs() })
    expect(snapshotEtag(a)).toBe(snapshotEtag(b))

    const bumped = regionInputs()
    bumped[3] = {
      ...bumped[3],
      dynamic: { ...bumped[3].dynamic, version: bumped[3].dynamic.version + 1 },
    }
    expect(snapshotEtag(buildSnapshot({ ...base, regions: bumped }))).not.toBe(
      snapshotEtag(a),
    )
    expect(
      snapshotEtag(
        buildSnapshot({
          ...base,
          war: { ...fixtures.war, warId: 'other' },
          regions: regionInputs(),
        }),
      ),
    ).not.toBe(snapshotEtag(a))
  })

  it('flattens to world coordinates and filters by team and category', () => {
    const snap = buildSnapshot({
      shard: 'able',
      now: 5,
      war: fixtures.war,
      regions: regionInputs(),
    })
    const all = flattenSnapshot(snap)
    expect(all.length).toBeGreaterThan(2000)
    const wardensBases = applyFilter(all, {
      teams: new Set(['WARDENS']),
      categories: new Set(['base']),
    })
    expect(wardensBases.length).toBeGreaterThan(0)
    expect(
      wardensBases.every(
        (s) => s.team === 'WARDENS' && s.def.category === 'base',
      ),
    ).toBe(true)
  })

  it('builds static data only for regions the layout knows', () => {
    const data = buildStaticData([
      { name: 'DeadLandsHex', labels: toLabels(fixtures.statics.DeadLandsHex) },
      { name: 'MadeUpHex', labels: [] },
    ])
    expect(data.regions.map((r) => r.name)).toEqual(['DeadLandsHex'])
    expect(data.regions[0].labels.length).toBeGreaterThan(0)
  })
})
