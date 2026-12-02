import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { planRun } from '#/shared/planner/plan-run'
import { expandRequirements } from '#/shared/planner/requirements'
import { buildGraph } from '#/shared/planner/road-graph'
import {
  SHIP_SPEED_ESTIMATE,
  runSelfDelivery,
  selfDelivery,
} from '#/shared/planner/self-delivery'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanRunInput, PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ExpandOptions, RunGoal } from '#/shared/planner/requirements'
import type { RawRoads } from '#/shared/planner/road-graph'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

const vehicle = (name: string) => {
  const v = data.vehicles.find((x) => x.name === name)
  if (!v) throw new Error(`no vehicle ${name}`)
  return v
}

const HAULER = 'R-1 Hauler'
const BARGE = 'BMS - Aquatipper'

/** Vertices every `step` units from x0 to x1 along y, joined in a chain. */
function chain(x0: number, x1: number, y: number, step: number, tier: number) {
  const points: Array<[number, number]> = []
  for (let x = x0; x <= x1; x += step) points.push([x, y])
  return { points, tier }
}

function raw(parts: Array<ReturnType<typeof chain>>): RawRoads {
  const xs: Array<number> = []
  const ys: Array<number> = []
  const a: Array<number> = []
  const b: Array<number> = []
  const tiers: Array<number> = []
  for (const part of parts) {
    const base = xs.length
    part.points.forEach(([x, y], i) => {
      xs.push(x)
      ys.push(y)
      if (i > 0) {
        a.push(base + i - 1)
        b.push(base + i)
        tiers.push(part.tier)
      }
    })
  }
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    edgesA: Uint32Array.from(a),
    edgesB: Uint32Array.from(b),
    tiers: Uint8Array.from(tiers),
  }
}

const opts: ExpandOptions = {
  faction: 'COLONIALS',
  gatherMethod: 'sledgehammer',
  allowMines: false,
  allowMpf: false,
  locked: new Set(),
  pinnedCapabilities: new Set(),
}

const site = (
  id: string,
  x: number,
  iconType: number,
  team: PlanSite['team'] = 'COLONIALS',
  y = 0,
): PlanSite => ({
  id,
  label: id,
  wx: x,
  wy: y,
  iconType,
  team,
  capabilities: [],
})

const TRUCK = { name: 'truck', speed: { road: 10, offRoad: 2 }, slots: 15 }

describe('stocked vehicle goals', () => {
  const goal: RunGoal = {
    kind: 'vehicle',
    vehicle: HAULER,
    cargo: [{ item: '7.62mm', crates: 3 }],
  }

  it('delivers the vehicle and the supplies it is loaded with', () => {
    const req = expandRequirements(data, goal, opts)
    const deliver = req.tasks.find((t) => t.id === req.deliverId)!
    expect(deliver.unit).toBe('vehicles')
    expect(deliver.inputs).toEqual([
      { item: HAULER, qty: 1 },
      { item: '7.62mm', qty: 3 },
    ])
    const made = req.tasks
      .filter((t) => t.kind === 'produce')
      .map((t) => t.item)
    expect(made).toContain(HAULER)
    expect(made).toContain('7.62mm')
    // The delivery waits on both the vehicle and the ammunition.
    expect(deliver.dependsOn).toHaveLength(2)
  })

  it('treats a vehicle goal without cargo as before', () => {
    const plain = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: HAULER },
      opts,
    )
    const empty = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: HAULER, cargo: [] },
      opts,
    )
    expect(empty).toEqual(plain)
  })
})

describe('how a vehicle moves itself', () => {
  it('drives a land vehicle with its own speed and slots', () => {
    expect(selfDelivery(vehicle(HAULER))).toEqual({
      mode: 'drive',
      vehicle: HAULER,
      speed: { road: 17.32, offRoad: 3.46 },
      slots: 15,
    })
  })

  it('sails a cargo ship at its wiki speed and hold', () => {
    expect(selfDelivery(vehicle(BARGE))).toMatchObject({
      mode: 'sail',
      speed: 5.5,
      slots: 15,
      speedEstimate: false,
    })
  })

  it('sails other ships at an estimated speed', () => {
    expect(selfDelivery(vehicle('Type C - “Charon”'))).toMatchObject({
      mode: 'sail',
      speed: SHIP_SPEED_ESTIMATE,
      slots: 0,
      speedEstimate: true,
    })
  })

  it('never moves a train or an aircraft by itself', () => {
    expect(selfDelivery(vehicle('BMS Black Bolt'))).toBeNull()
    expect(selfDelivery(vehicle('Mergo-4 “Myrmidon”'))).toBeNull()
  })

  it('drives only when asked, but ships always sail', () => {
    expect(runSelfDelivery(vehicle(HAULER), false)).toBeNull()
    expect(runSelfDelivery(vehicle(HAULER), true)?.mode).toBe('drive')
    expect(runSelfDelivery(vehicle(BARGE), false)?.mode).toBe('sail')
    expect(runSelfDelivery(null, true)).toBeNull()
  })
})

describe('a vehicle that drives itself', () => {
  // field, refinery, garage, factory on a straight road, the destination far east.
  const graph = buildGraph(raw([chain(0, 2000, 0, 100, 3)]))
  const sites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('garage', 200, 12),
    site('factory', 300, 34),
    site('dest', 2000, 56),
  ]
  const run = (
    goal: RunGoal,
    selfDeliver: boolean,
    over: Partial<PlanRunInput> = {},
  ) =>
    planRun({
      graph,
      sites,
      destinationId: 'dest',
      start: null,
      requirements: expandRequirements(data, goal, opts),
      faction: 'COLONIALS',
      transport: TRUCK,
      drivenSpeed: null,
      drivenVehicle: vehicle(HAULER),
      selfDelivery: runSelfDelivery(vehicle(HAULER), selfDeliver),
      ...over,
    })

  it('drives the last leg at its own speed, with no truck', () => {
    const goal: RunGoal = { kind: 'vehicle', vehicle: HAULER }
    const towed = run(goal, false)
    const driven = run(goal, true)
    expect(driven.complete).toBe(true)
    const last = driven.legs.at(-1)!
    expect(last.own).toEqual({ vehicle: HAULER, mode: 'drive' })
    // 1,800 units of paved road from the garage, at the hauler's 17.32 m/s.
    expect(last.travelSec).toBeCloseTo(
      (1800 * METRES_PER_UNIT) / (17.32 * 1.05),
      0,
    )
    expect(towed.legs.at(-1)!.own).toBeUndefined()
    expect(driven.totals.activeSec).toBeLessThan(towed.totals.activeSec)
    expect(driven.warnings.join(' ')).toContain(
      `${HAULER} drives itself once it is ready`,
    )
  })

  it('only marks legs after the vehicle exists as driven by it', () => {
    const plan = run({ kind: 'vehicle', vehicle: HAULER }, true)
    const built = plan.steps.findIndex((s) => s.item === HAULER)
    for (const leg of plan.legs) {
      expect(leg.own !== undefined).toBe(leg.toStep > built)
    }
  })

  it('carries the cargo in its own slots, in several trips when it must', () => {
    const fits = run(
      {
        kind: 'vehicle',
        vehicle: HAULER,
        cargo: [{ item: '7.62mm', crates: 5 }],
      },
      true,
    )
    expect(fits.complete).toBe(true)
    expect(fits.steps.at(-1)?.title).toBe(
      `Deliver ${HAULER} loaded with 5 crates of 7.62mm`,
    )
    const ownLegs = fits.legs.filter((l) => l.own)
    expect(ownLegs.length).toBeGreaterThan(0)
    expect(ownLegs.every((l) => l.loads === 1)).toBe(true)

    const tooMuch = run(
      {
        kind: 'vehicle',
        vehicle: HAULER,
        cargo: [{ item: '7.62mm', crates: 40 }],
      },
      true,
    )
    expect(tooMuch.legs.at(-1)?.own).toBeDefined()
    expect(tooMuch.legs.at(-1)?.loads).toBe(3)
    expect(tooMuch.warnings.join(' ')).toContain('cannot take all the supplies')
  })

  it('keeps a truck alongside a vehicle with no slots that has cargo to carry', () => {
    const slotless = { ...vehicle(HAULER), slots: 0 }
    const plan = run(
      {
        kind: 'vehicle',
        vehicle: HAULER,
        cargo: [{ item: '7.62mm', crates: 2 }],
      },
      true,
      { selfDelivery: runSelfDelivery(slotless, true) },
    )
    expect(plan.complete).toBe(true)
    expect(plan.legs.at(-1)?.own).toBeUndefined()
    expect(plan.warnings).toContain(
      `${HAULER} has no cargo slots, so the truck carries the supplies alongside it.`,
    )
  })

  it('drives a vehicle picked up from stock straight away', () => {
    const req = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: HAULER },
      {
        ...opts,
        pickups: [{ item: HAULER, units: 1, siteId: 'depot', label: 'depot' }],
      },
    )
    const plan = run({ kind: 'vehicle', vehicle: HAULER }, true, {
      sites: [...sites, site('depot', 500, 33)],
      requirements: req,
    })
    expect(plan.steps.map((s) => s.action)).toEqual(['pickup', 'deliver'])
    expect(plan.legs.at(-1)?.own?.mode).toBe('drive')
  })
})

describe('a ship that sails itself', () => {
  // Two islands with no road between them; a sea lane runs past both.
  const islands = buildGraph(
    raw([chain(0, 300, 0, 100, 3), chain(2000, 2300, 0, 100, 3)]),
  )
  const sea = { graph: buildGraph(raw([chain(0, 2300, 100, 100, 0)])) }
  const sites = [
    site('field', 0, 20, 'NONE'),
    site('refinery', 100, 17),
    site('shipyard', 200, 18),
    site('dest', 2300, 56),
  ]
  const run = (over: Partial<PlanRunInput> = {}, goal?: RunGoal) =>
    planRun({
      graph: islands,
      sea,
      sites,
      destinationId: 'dest',
      start: null,
      requirements: expandRequirements(
        data,
        goal ?? { kind: 'vehicle', vehicle: BARGE },
        opts,
      ),
      faction: 'COLONIALS',
      transport: TRUCK,
      drivenSpeed: null,
      drivenVehicle: vehicle(BARGE),
      selfDelivery: runSelfDelivery(vehicle(BARGE), false),
      ...over,
    })

  it('sails from the shipyard to the destination over water', () => {
    const plan = run()
    expect(plan.ok && plan.complete).toBe(true)
    const last = plan.legs.at(-1)!
    expect(last.own).toEqual({ vehicle: BARGE, mode: 'sail' })
    expect(last.segments?.map((s) => s.mode)).toEqual(['sea'])
    expect(last.sailSec).toBe(last.travelSec)
    expect(last.travelSec).toBeCloseTo(last.metres / 5.5, 3)
    expect(plan.totals.sailSec).toBeCloseTo(last.travelSec, 3)
    // The materials still go to the shipyard by truck.
    expect(plan.legs.slice(0, -1).every((l) => !l.own)).toBe(true)
  })

  it('has no route to the other island when nothing sails itself', () => {
    const plan = run({ selfDelivery: null })
    expect(plan.complete).toBe(false)
    expect(plan.noLandRoute).toBe(true)
  })

  it('takes supplies in its hold', () => {
    const plan = run(
      {
        sites: [...sites, site('factory', 300, 34)],
      },
      {
        kind: 'vehicle',
        vehicle: BARGE,
        cargo: [{ item: '7.62mm', crates: 4 }],
      },
    )
    expect(plan.complete).toBe(true)
    expect(plan.legs.at(-1)?.own?.mode).toBe('sail')
    expect(plan.warnings.join(' ')).toContain('with the supplies in its hold')
  })

  it('says so when the destination is not on the water', () => {
    const plan = run({
      sites: [...sites.slice(0, 3), site('dest', 2300, 56, 'COLONIALS', 600)],
    })
    expect(plan.complete).toBe(false)
    expect(plan.missing).toContain(
      `${BARGE} sails itself, but dest is not on navigable water. Deliver it to a Seaport, or to a site on the shore.`,
    )
    expect(plan.missing.filter((m) => m.includes('Shipyard'))).toEqual([])
  })

  const request = (goal: RunGoal, selfDeliver = false): PlanRequest => ({
    goal,
    destinationId: 'dest',
    start: null,
    faction: 'COLONIALS',
    transportName: '',
    options: {
      gatherMethod: 'sledgehammer',
      allowMines: false,
      allowMpf: false,
      safeRoutesOnly: false,
      craftFromScratch: true,
      selfDeliver,
      compare: 'off',
      locked: [],
    },
    sites: [...sites, site('factory', 300, 34)],
    blockedPoints: [],
    pickups: [],
    onHand: [],
    agingStockpiles: [],
  })
  const plan = (req: PlanRequest) =>
    planRequest(data, createPlannerCache(islands, sea.graph, null), req)

  it('always sails a ship, and reports how it moved', () => {
    const p = plan(request({ kind: 'vehicle', vehicle: BARGE }))
    expect(p.complete).toBe(true)
    expect(p.selfDelivery?.mode).toBe('sail')
  })

  it('plans a ship with no hold alone, and says the supplies need their own run', () => {
    const gunboat = 'Type C - “Charon”'
    const p = plan(
      request({
        kind: 'vehicle',
        vehicle: gunboat,
        cargo: [{ item: '7.62mm', crates: 2 }],
      }),
    )
    expect(p.complete).toBe(false)
    expect(p.missing).toContain(
      `${gunboat} has no cargo hold, so it cannot carry the supplies. Deliver them on a separate run.`,
    )
    expect(p.steps.some((s) => s.item === '7.62mm')).toBe(false)
    expect(p.legs.at(-1)?.own?.mode).toBe('sail')
  })
})
