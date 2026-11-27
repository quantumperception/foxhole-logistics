import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fixtures } from '../fixtures/load'
import { buildSnapshot, toLabels } from '#/shared/build-snapshot'
import { flattenSnapshot } from '#/shared/map-model'
import {
  createPlannerCache,
  planRequest,
  transportOptions,
} from '#/shared/planner/plan-entry'
import { crateCapacity } from '#/shared/planner/requirements'
import { buildGraph } from '#/shared/planner/road-graph'
import {
  parseHeader,
  parseStockpileExport,
} from '#/shared/stockpile/csv-parser'
import {
  formatAge,
  freshness,
  pickupSources,
  reconcile,
} from '#/shared/stockpile/lifecycle'
import {
  buildItemIndex,
  matchStructure,
  resolveItems,
} from '#/shared/stockpile/resolve'
import { anchorOf } from '#/shared/structure-key'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ItemNameRow, Stockpile } from '#/shared/stockpile/types'

const readJson = <T>(rel: string): T =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'),
  ) as T
const data = readJson<RecipeData>('../../src/shared/data/recipes.json')
const catalog = readJson<Array<ItemNameRow>>(
  '../../src/shared/data/item-names.json',
)
const sample = readFileSync(
  fileURLToPath(
    new URL('../fixtures/stockpile/terminus-seaport.txt', import.meta.url),
  ),
  'utf8',
)
const index = buildItemIndex(
  catalog,
  data.vehicles.map((v) => v.name),
)

const snapshot = buildSnapshot({
  shard: 'able',
  now: 1,
  war: fixtures.war,
  regions: fixtures.maps.map((name) => ({
    name,
    dynamic: fixtures.dynamic[name],
    labels: toLabels(fixtures.statics[name]),
    fetchedAt: 1,
    stale: false,
  })),
})
const structures = flattenSnapshot(snapshot)

describe('export parser', () => {
  const parsed = parseStockpileExport(sample)

  it('reads the header fields and coordinates', () => {
    if (!parsed.ok) throw new Error('expected ok')
    expect(parsed.header).toEqual({
      hexDisplay: 'Terminus',
      town: 'Rising Loom',
      typeDisplay: 'Seaport',
      stockpileName: 'Public',
      x: 0.4577449,
      y: 0.6644695,
      exportedAtRaw: '2026.06.23-16.30.38',
    })
    expect(parsed.kind).toBe('contents')
  })

  it('keeps non-zero rows, crated or not, across blank category lines', () => {
    if (!parsed.ok) throw new Error('expected ok')
    expect(parsed.rows).toEqual([
      { name: 'Argenti r.II Rifle (Crate)', quantity: 32 },
      { name: '7.62mm (Crate)', quantity: 60 },
      { name: 'O’Brien V.101 Freeman', quantity: 2 },
      { name: 'Basic Materials (Crate)', quantity: 25 },
    ])
  })

  it('handles names with " - ", empty names, decimal commas, CRLF and a BOM', () => {
    expect(
      parseHeader(
        'Deadlands - Abandoned Ward - Storage Depot - A - B - X: 0.5 Y: 0.25',
      )?.stockpileName,
    ).toBe('A - B')
    expect(
      parseHeader(
        'Deadlands - Abandoned Ward - Storage Depot -  - X: 0.5 Y: 0.25',
      )?.stockpileName,
    ).toBe('')
    const old = parseHeader(
      'Deadlands - Abandoned Ward - Seaport - Public - X: 0,4577449 Y: 0,6644695,2026.06.23-16.30.38',
    )
    expect(old?.x).toBeCloseTo(0.4577449, 7)
    expect(old?.y).toBeCloseTo(0.6644695, 7)
    const crlf = parseStockpileExport(
      '﻿Deadlands - Town - Seaport - Public - X: 0.5 Y: 0.5\r\n7.62mm (Crate),3\r\n',
    )
    expect(crlf.ok && crlf.rows).toEqual([
      { name: '7.62mm (Crate)', quantity: 3 },
    ])
  })

  it('rejects text that is not an export', () => {
    expect(parseStockpileExport('')).toEqual({ ok: false, error: 'empty' })
    expect(parseStockpileExport('hello world\n1,2')).toEqual({
      ok: false,
      error: 'no-header',
    })
    expect(parseStockpileExport('x'.repeat(200_001))).toEqual({
      ok: false,
      error: 'too-large',
    })
  })

  it('flags signed quantities as a delta export', () => {
    const delta = parseStockpileExport(
      'Deadlands - Town - Seaport - Public - X: 0.5 Y: 0.5\n7.62mm (Crate),-4\nBandages (Crate),+2',
    )
    expect(delta.ok && delta.kind).toBe('delta-suspected')
  })

  it('reports lines it could not read', () => {
    const odd = parseStockpileExport(
      'Deadlands - Town - Seaport - Public - X: 0.5 Y: 0.5\nnot a row\n7.62mm (Crate),4',
    )
    expect(odd.ok && odd.warnings).toHaveLength(1)
    expect(odd.ok && odd.rows).toHaveLength(1)
  })
})

describe('item resolution', () => {
  const parsed = parseStockpileExport(sample)
  if (!parsed.ok) throw new Error('expected ok')
  const items = resolveItems(parsed.rows, index)

  it('resolves crated items and curly-quoted vehicle names', () => {
    expect(items.find((i) => i.name === '7.62mm')).toMatchObject({
      code: 'RifleAmmo',
      crated: true,
      quantity: 60,
    })
    const freeman = items.find((i) => i.name.includes('Freeman'))
    expect(freeman?.code).not.toBeNull()
    expect(freeman?.crated).toBe(false)
  })

  it('resolves localized names to the same item as English', () => {
    const [de] = resolveItems([{ name: '7,62mm (Kiste)', quantity: 4 }], index)
    const [en] = resolveItems([{ name: '7.62mm (Crate)', quantity: 4 }], index)
    expect(de.code).toBe(en.code)
    expect(de.name).toBe('7.62mm')
    expect(de.crated).toBe(true)
  })

  it('keeps unknown rows instead of dropping them', () => {
    const [unknown] = resolveItems(
      [{ name: 'Mystery Widget (Crate)', quantity: 7 }],
      index,
    )
    expect(unknown).toEqual({
      code: null,
      name: 'Mystery Widget (Crate)',
      quantity: 7,
      crated: true,
      category: null,
    })
  })
})

describe('structure matching', () => {
  const seaport = structures.find(
    (s) => s.region === 'TerminusHex' && s.iconType === 52,
  )!

  it('matches an export to its structure by hex name and coordinates', () => {
    const m = matchStructure(
      { hexDisplay: 'Terminus', x: seaport.x, y: seaport.y },
      structures,
    )
    expect(m.kind).toBe('exact')
    expect(m.kind !== 'none' && m.structure.key).toBe(seaport.key)
  })

  it('asks for confirmation when the nearest structure is only close', () => {
    const m = matchStructure(
      { hexDisplay: 'Terminus', x: seaport.x + 0.004, y: seaport.y },
      structures,
    )
    expect(m.kind).toBe('near')
  })

  it('finds nothing far from any stockpile-capable structure', () => {
    expect(
      matchStructure({ hexDisplay: 'Terminus', x: 0.01, y: 0.5 }, []),
    ).toEqual({ kind: 'none', reason: 'nothing-close' })
  })

  it('falls back to a unique coordinate match when the hex name is localized', () => {
    const m = matchStructure(
      { hexDisplay: 'Endstation', x: seaport.x, y: seaport.y },
      structures,
    )
    expect(m.kind !== 'none' && m.structure.key).toBe(seaport.key)
    expect(
      matchStructure(
        { hexDisplay: 'Endstation', x: 0.011, y: 0.5 },
        structures,
      ),
    ).toEqual({ kind: 'none', reason: 'unknown-region' })
  })
})

describe('stockpile lifecycle', () => {
  const depot = structures.find((s) => s.iconType === 33 && s.team !== 'NONE')!
  const HOUR = 3_600_000
  const make = (over: Partial<Stockpile> = {}): Stockpile => ({
    id: 'sp1',
    schema: 1,
    shard: 'able',
    warId: fixtures.war.warId,
    siteId: depot.key,
    anchor: anchorOf(depot.region, depot.iconType, depot.x, depot.y),
    teamAtImport: depot.team,
    name: 'Public',
    header: {
      hexDisplay: depot.regionDisplayName,
      town: depot.town ?? '',
      typeDisplay: 'Storage Depot',
      exportedAtRaw: null,
    },
    importedAt: 0,
    items: [
      {
        code: 'RifleAmmo',
        name: '7.62mm',
        quantity: 10,
        crated: true,
        category: null,
      },
      {
        code: null,
        name: 'Mystery',
        quantity: 3,
        crated: false,
        category: null,
      },
    ],
    rawText: '',
    ...over,
  })

  it('keeps a stockpile current while its structure and owner are unchanged', () => {
    const r = reconcile([make()], snapshot, structures, new Set(), 5)
    expect(r.stockpiles[0].state).toBe('current')
    expect(r.changed).toEqual([])
  })

  it('archives stockpiles from another war or shard', () => {
    const r = reconcile(
      [make({ warId: 'old-war' }), make({ shard: 'baker' })],
      snapshot,
      structures,
      new Set(),
      5,
    )
    expect(r.stockpiles.map((s) => s.state)).toEqual(['archived', 'archived'])
  })

  it('invalidates a stockpile when the structure changes hands', () => {
    const other = depot.team === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
    const r = reconcile(
      [make({ teamAtImport: other })],
      snapshot,
      structures,
      new Set(),
      99,
    )
    expect(r.stockpiles[0].state).toBe('invalidated')
    expect(r.changed[0].invalidated).toEqual({
      reason: 'owner-changed',
      at: 99,
      newTeam: depot.team,
    })
  })

  it('never invalidates on data from a stale region', () => {
    const other = depot.team === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
    const stale = structures.map((s) =>
      s.key === depot.key ? { ...s, regionStale: true } : s,
    )
    const r = reconcile(
      [make({ teamAtImport: other })],
      snapshot,
      stale,
      new Set(),
      5,
    )
    expect(r.stockpiles[0].state).toBe('current')
  })

  it('rebinds to a nudged structure and reports a vanished one as missing', () => {
    const nudged = make({ siteId: 'gone-key' })
    const r = reconcile([nudged], snapshot, structures, new Set(), 5)
    expect(r.stockpiles[0].state).toBe('current')
    expect(r.changed[0].siteId).toBe(depot.key)
    const gone = reconcile(
      [make({ siteId: 'gone-key' })],
      snapshot,
      structures.filter((s) => s.key !== depot.key),
      new Set(),
      5,
    )
    expect(gone.stockpiles[0].state).toBe('missing')
    expect(gone.changed).toEqual([])
  })

  it('tracks pinned-site stockpiles by site id', () => {
    const pinned = make({ siteId: 'pin-1', anchor: null })
    expect(
      reconcile([pinned], snapshot, structures, new Set(['pin-1']), 5)
        .stockpiles[0].state,
    ).toBe('current')
    expect(
      reconcile([pinned], snapshot, structures, new Set(), 5).stockpiles[0]
        .state,
    ).toBe('missing')
  })

  it('grades age against the two thresholds', () => {
    expect(freshness(0, 5 * HOUR, 6, 24)).toBe('fresh')
    expect(freshness(0, 7 * HOUR, 6, 24)).toBe('aging')
    expect(freshness(0, 25 * HOUR, 6, 24)).toBe('expired')
    expect(formatAge(0, 30_000)).toBe('just now')
    expect(formatAge(0, 5 * 60_000)).toBe('5 min ago')
    expect(formatAge(0, 3 * HOUR)).toBe('3 h ago')
    expect(formatAge(0, 72 * HOUR)).toBe('3 days ago')
  })

  it('offers only fresh enough, own-faction, resolved stock to the planner', () => {
    const faction = depot.team as 'WARDENS' | 'COLONIALS'
    const reconciled = reconcile([make()], snapshot, structures, new Set(), 5)
    const args = {
      stockpiles: reconciled.stockpiles,
      faction,
      freshHours: 6,
      maxHours: 24,
      crateCapacity: (item: string) => crateCapacity(data, item),
      siteLabel: () => 'Depot',
    }
    const fresh = pickupSources({ ...args, now: HOUR })
    expect(fresh.sources).toEqual([
      {
        item: '7.62mm',
        units: 400,
        siteId: depot.key,
        label: 'Depot (Public)',
      },
    ])
    expect(fresh.aging).toEqual([])
    expect(pickupSources({ ...args, now: 8 * HOUR }).aging).toEqual([
      'Depot (Public)',
    ])
    expect(pickupSources({ ...args, now: 30 * HOUR }).sources).toEqual([])
    const enemy = faction === 'WARDENS' ? 'COLONIALS' : 'WARDENS'
    expect(
      pickupSources({ ...args, faction: enemy, now: HOUR }).sources,
    ).toEqual([])
  })
})

describe('plan request', () => {
  // West-east road with vertices every 100 units.
  const graph = buildGraph({
    xs: Float32Array.from({ length: 11 }, (_, i) => i * 100),
    ys: new Float32Array(11),
    edgesA: Uint32Array.from({ length: 10 }, (_, i) => i),
    edgesB: Uint32Array.from({ length: 10 }, (_, i) => i + 1),
    tiers: new Uint8Array(10).fill(3),
  })
  const site = (
    id: string,
    x: number,
    iconType: number | null,
    team: PlanSite['team'] = 'COLONIALS',
  ): PlanSite => ({
    id,
    label: id,
    wx: x,
    wy: 0,
    iconType,
    team,
    capabilities: [],
  })
  const sites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('factory', 100, 34),
    site('home', 150, 56),
    site('depot-near', 800, 33),
    site('depot-far', 0, 33),
    site('dest', 1000, 56),
  ]
  const request = (over: Partial<PlanRequest> = {}): PlanRequest => ({
    goal: { kind: 'supplies', items: [{ item: '7.62mm', crates: 2 }] },
    destinationId: 'dest',
    start: null,
    faction: 'COLONIALS',
    transportName: 'R-1 Hauler',
    options: {
      gatherMethod: 'sledgehammer',
      allowMines: false,
      allowMpf: false,
      safeRoutesOnly: true,
      craftFromScratch: false,
      locked: [],
    },
    sites,
    blockedPoints: [],
    pickups: [],
    onHand: [],
    agingStockpiles: [],
    ...over,
  })

  it('offers the faction trucks and a flatbed with real speeds', () => {
    const names = transportOptions(data, 'COLONIALS').map((t) => t.name)
    expect(names[0]).toBe('R-1 Hauler')
    expect(names).not.toContain('Dunne Transport')
    expect(names.some((n) => n.includes('Flatbed'))).toBe(true)
    expect(transportOptions(data, 'WARDENS')[0]).toMatchObject({
      name: 'Dunne Transport',
      slots: 15,
      speed: { road: 17.32, offRoad: 3.46 },
    })
  })

  it('crafts when there is no stock', () => {
    const plan = planRequest(data, createPlannerCache(graph), request())
    expect(plan.complete).toBe(true)
    expect(plan.usedStockpiles).toBe(false)
    expect(plan.hasRoads).toBe(true)
    expect(plan.transport.name).toBe('R-1 Hauler')
  })

  it('pulls from a stockpile when that is faster, nearest first', () => {
    const plan = planRequest(
      data,
      createPlannerCache(graph),
      request({
        pickups: [
          {
            item: '7.62mm',
            units: 400,
            siteId: 'depot-far',
            label: 'depot-far',
          },
          {
            item: '7.62mm',
            units: 400,
            siteId: 'depot-near',
            label: 'depot-near',
          },
        ],
        agingStockpiles: ['depot-near (Public)'],
      }),
    )
    expect(plan.usedStockpiles).toBe(true)
    expect(plan.steps.map((s) => s.siteId)).toEqual(['depot-near', 'dest'])
    expect(plan.warnings.join(' ')).toContain('imported a while ago')
  })

  describe('stock only and deadline', () => {
    const stock = [
      {
        item: '7.62mm',
        units: 400,
        siteId: 'depot-near',
        label: 'depot-near',
      },
    ]

    it('moves existing stock without gathering or producing', () => {
      const plan = planRequest(
        data,
        createPlannerCache(graph),
        request({
          pickups: stock,
          options: { ...request().options, stockOnly: true },
        }),
      )
      expect(plan.complete).toBe(true)
      expect(plan.usedStockpiles).toBe(true)
      expect(plan.steps.map((s) => s.action)).toEqual(['pickup', 'deliver'])
    })

    it('reports what stock cannot cover instead of planning production', () => {
      const plan = planRequest(
        data,
        createPlannerCache(graph),
        request({ options: { ...request().options, stockOnly: true } }),
      )
      expect(plan.complete).toBe(false)
      expect(plan.missing.join(' ')).toContain('Not enough stock on hand')
    })

    it('flags a plan that cannot make the deadline and names what must be made', () => {
      const plan = planRequest(
        data,
        createPlannerCache(graph),
        request({ options: { ...request().options, deadlineSec: 60 } }),
      )
      expect(plan.deadline).toMatchObject({ limitSec: 60, met: false })
      expect(plan.deadline!.overBySec).toBeGreaterThan(0)
      expect(plan.deadline!.productionItems.length).toBeGreaterThan(0)
    })

    it('meets a deadline from stock', () => {
      const plan = planRequest(
        data,
        createPlannerCache(graph),
        request({
          pickups: stock,
          options: { ...request().options, deadlineSec: 3600 },
        }),
      )
      expect(plan.deadline).toMatchObject({ met: true, overBySec: 0 })
      expect(plan.deadline!.productionItems).toEqual([])
    })

    it('has no deadline unless one is requested', () => {
      expect(
        planRequest(data, createPlannerCache(graph), request()).deadline,
      ).toBeNull()
    })
  })

  it('crafts anyway when asked to, or when the stock is a long detour', () => {
    const pickups = [
      { item: '7.62mm', units: 400, siteId: 'depot-far', label: 'depot-far' },
    ]
    const forced = planRequest(
      data,
      createPlannerCache(graph),
      request({
        pickups,
        options: { ...request().options, craftFromScratch: true },
      }),
    )
    expect(forced.usedStockpiles).toBe(false)

    // One crate for a base next to the factory: making it beats a cross-map pickup.
    const detour = planRequest(
      data,
      createPlannerCache(graph),
      request({
        goal: { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
        destinationId: 'home',
        sites: [
          ...sites.filter((s) => !s.id.startsWith('depot')),
          site('depot-far', 100_000, 33),
        ],
        pickups: [
          {
            item: '7.62mm',
            units: 40,
            siteId: 'depot-far',
            label: 'depot-far',
          },
        ],
      }),
    )
    expect(detour.usedStockpiles).toBe(false)
    expect(detour.steps.map((s) => s.action)).toContain('gather')
  })

  it('keeps routes off enemy ground in safe mode and names a seaport when cut off', () => {
    const cut = planRequest(
      data,
      createPlannerCache(graph),
      request({
        sites: [
          ...sites,
          site('enemy-town', 500, 56, 'WARDENS'),
          site('port', 200, 52),
        ],
      }),
    )
    expect(cut.complete).toBe(false)
    expect(cut.noLandRoute).toBe(true)
    expect(cut.missing.join(' ')).toContain('Nearest friendly seaport: port')

    const open = planRequest(
      data,
      createPlannerCache(graph),
      request({
        sites: [...sites, site('enemy-town', 500, 56, 'WARDENS')],
        options: { ...request().options, safeRoutesOnly: false },
      }),
    )
    expect(open.complete).toBe(true)
    expect(open.noLandRoute).toBe(false)
  })

  it('reports no land route when a blocked point cuts the only road', () => {
    const blocked = planRequest(
      data,
      createPlannerCache(graph),
      request({ blockedPoints: [{ x: 500, y: 0, radius: 20 }] }),
    )
    expect(blocked.complete).toBe(false)
    expect(blocked.noLandRoute).toBe(true)
  })

  it('falls back to straight-line legs without road data', () => {
    const plan = planRequest(data, createPlannerCache(null), request())
    expect(plan.ok).toBe(true)
    expect(plan.hasRoads).toBe(false)
    expect(plan.legs.every((l) => l.approximate)).toBe(true)
    expect(plan.warnings.join(' ')).toContain('straight-line')
  })
})
