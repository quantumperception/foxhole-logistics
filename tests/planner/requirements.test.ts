import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  chooseRecipe,
  crateCapacity,
  expandRequirements,
  mpfCostFactor,
} from '#/shared/planner/requirements'
import { hasCapability } from '#/shared/planner/site-kinds'
import {
  HAMMER_BUILD_SEC,
  formatDistance,
  formatDuration,
} from '#/shared/planner/timing'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { ExpandOptions, Task } from '#/shared/planner/requirements'

const data = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../src/shared/data/recipes.json', import.meta.url),
    ),
    'utf8',
  ),
) as RecipeData

const SPATHA = '85K-a “Spatha”'
const FALCHION = '85K-b “Falchion”'

const opts = (over: Partial<ExpandOptions> = {}): ExpandOptions => ({
  faction: 'COLONIALS',
  gatherMethod: 'sledgehammer',
  allowMines: false,
  allowMpf: false,
  locked: new Set(),
  pinnedCapabilities: new Set(),
  ...over,
})

const find = (tasks: Array<Task>, kind: Task['kind'], item: string) => {
  const t = tasks.find((x) => x.kind === kind && x.item === item)
  if (!t) throw new Error(`no ${kind} task for ${item}`)
  return t
}

describe('supplies requirements', () => {
  const req = expandRequirements(
    data,
    { kind: 'supplies', items: [{ item: '7.62mm', crates: 20 }] },
    opts(),
  )

  it('expands 20 crates of 7.62mm down to salvage', () => {
    const factory = find(req.tasks, 'produce', '7.62mm')
    const refinery = find(req.tasks, 'produce', 'Basic Materials')
    const gather = find(req.tasks, 'gather', 'Salvage')
    expect(factory.qty).toBe(20)
    expect(factory.unit).toBe('crates')
    expect(factory.inputs).toEqual([{ item: 'Basic Materials', qty: 1600 }])
    expect(refinery.qty).toBe(1600)
    expect(refinery.inputs).toEqual([{ item: 'Salvage', qty: 3200 }])
    expect(gather.qty).toBe(3200)
    expect(req.rawTotals).toEqual([{ item: 'Salvage', qty: 3200 }])
    expect(req.missing).toEqual([])
  })

  it('places each task at the right kind of site', () => {
    expect(find(req.tasks, 'produce', '7.62mm').site).toMatchObject({
      type: 'world',
      iconTypes: [34],
    })
    expect(find(req.tasks, 'produce', 'Basic Materials').site).toMatchObject({
      iconTypes: [17],
    })
    expect(find(req.tasks, 'gather', 'Salvage').site).toMatchObject({
      iconTypes: [20],
    })
  })

  it('orders tasks by dependency: gather, refine, produce, deliver', () => {
    const gather = find(req.tasks, 'gather', 'Salvage')
    const refinery = find(req.tasks, 'produce', 'Basic Materials')
    const factory = find(req.tasks, 'produce', '7.62mm')
    const deliver = req.tasks.find((t) => t.id === req.deliverId)!
    expect(refinery.dependsOn).toEqual([gather.id])
    expect(factory.dependsOn).toEqual([refinery.id])
    expect(deliver.dependsOn).toEqual([factory.id])
  })

  it('times production from the recipe and gathering from the method', () => {
    expect(find(req.tasks, 'produce', '7.62mm').durationSec).toBe(20 * 50)
    expect(
      find(req.tasks, 'produce', 'Basic Materials').durationSec,
    ).toBeCloseTo(1600 * 0.48)
    expect(find(req.tasks, 'gather', 'Salvage').durationSec).toBe(1600)
    const byHand = expandRequirements(
      data,
      { kind: 'supplies', items: [{ item: '7.62mm', crates: 20 }] },
      opts({ gatherMethod: 'hammer' }),
    )
    expect(find(byHand.tasks, 'gather', 'Salvage').durationSec).toBe(3200)
  })

  it('adds mines to gather sites only when allowed', () => {
    const withMines = expandRequirements(
      data,
      { kind: 'supplies', items: [{ item: '7.62mm', crates: 1 }] },
      opts({ allowMines: true }),
    )
    expect(find(withMines.tasks, 'gather', 'Salvage').site).toMatchObject({
      iconTypes: [20, 38],
    })
  })

  it('merges demand for a shared material across several items', () => {
    const two = expandRequirements(
      data,
      {
        kind: 'supplies',
        items: [
          { item: '7.62mm', crates: 10 },
          { item: '7.62mm', crates: 10 },
        ],
      },
      opts(),
    )
    expect(two.tasks.filter((t) => t.item === 'Basic Materials')).toHaveLength(
      1,
    )
    expect(find(two.tasks, 'gather', 'Salvage').qty).toBe(3200)
  })
})

describe('stock pickups', () => {
  const goal = {
    kind: 'supplies' as const,
    items: [{ item: '7.62mm', crates: 20 }],
  }
  const cap = crateCapacity(data, '7.62mm')!

  it('replaces the whole chain when a stockpile covers the goal', () => {
    const req = expandRequirements(
      data,
      goal,
      opts({
        pickups: [
          { item: '7.62mm', units: 30 * cap, siteId: 's1', label: 'Depot' },
        ],
      }),
    )
    expect(req.tasks.map((t) => t.kind)).toEqual(['pickup', 'deliver'])
    expect(req.tasks[0]).toMatchObject({
      qty: 20,
      unit: 'crates',
      fixedSiteId: 's1',
    })
    expect(req.rawTotals).toEqual([])
  })

  it('produces only the shortfall when a stockpile covers part', () => {
    const req = expandRequirements(
      data,
      goal,
      opts({
        pickups: [
          { item: '7.62mm', units: 5 * cap, siteId: 's1', label: 'Depot' },
        ],
      }),
    )
    expect(find(req.tasks, 'pickup', '7.62mm').qty).toBe(5)
    expect(find(req.tasks, 'produce', '7.62mm').qty).toBe(15)
    expect(find(req.tasks, 'gather', 'Salvage').qty).toBe(15 * 80 * 2)
    const deliver = req.tasks.find((t) => t.id === req.deliverId)!
    expect(deliver.dependsOn).toHaveLength(2)
  })

  it('uses stocked intermediate materials and skips gathering', () => {
    const req = expandRequirements(
      data,
      goal,
      opts({
        pickups: [
          {
            item: 'Basic Materials',
            units: 1600,
            siteId: 's2',
            label: 'Depot',
          },
        ],
      }),
    )
    expect(req.tasks.some((t) => t.kind === 'gather')).toBe(false)
    const factory = find(req.tasks, 'produce', '7.62mm')
    expect(factory.dependsOn).toEqual([
      find(req.tasks, 'pickup', 'Basic Materials').id,
    ])
  })
})

describe('vehicle requirements', () => {
  it('plans a base chassis entirely on world structures', () => {
    const req = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: FALCHION },
      opts(),
    )
    const garage = find(req.tasks, 'produce', FALCHION)
    expect(garage.site).toMatchObject({ type: 'world', iconTypes: [12] })
    expect(garage.unit).toBe('vehicles')
    expect(garage.durationSec).toBe(HAMMER_BUILD_SEC)
    expect(garage.estimate).toBe(true)
    expect(find(req.tasks, 'produce', 'Refined Materials').qty).toBe(135)
    expect(find(req.tasks, 'gather', 'Components').qty).toBe(2700)
    expect(req.missing).toEqual([])
  })

  it('follows the upgrade chain for a variant and reports missing facilities', () => {
    const req = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: SPATHA },
      opts(),
    )
    const assembly = find(req.tasks, 'produce', SPATHA)
    expect(assembly.site).toEqual({
      type: 'pinned',
      capability: 'Small Assembly Station/Tank Factory',
      label: 'Small Assembly Station with Tank Factory',
    })
    expect(assembly.inputs).toContainEqual({ item: FALCHION, qty: 1 })
    expect(assembly.dependsOn).toContain(
      find(req.tasks, 'produce', FALCHION).id,
    )
    // 12 direct + 8 inside Assembly Materials IV, made 1 per batch at a Metalworks.
    expect(
      find(req.tasks, 'produce', 'Processed Construction Materials').qty,
    ).toBe(20)
    expect(req.missing.some((m) => m.includes('Tank Factory'))).toBe(true)
    expect(req.missing.length).toBeGreaterThan(1)
  })

  it('is complete once the needed facilities are pinned', () => {
    const first = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: SPATHA },
      opts(),
    )
    const capabilities = new Set(
      first.tasks.flatMap((t) =>
        t.site.type === 'pinned' && t.kind !== 'deliver'
          ? [t.site.capability]
          : [],
      ),
    )
    const req = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: SPATHA },
      opts({ pinnedCapabilities: capabilities }),
    )
    expect(req.missing).toEqual([])
  })

  it('refuses a wrong-faction vehicle and a tech-locked one', () => {
    const wrong = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: FALCHION },
      opts({ faction: 'WARDENS' }),
    )
    expect(wrong.missing).toEqual([`No recipe found for ${FALCHION}.`])
    const locked = expandRequirements(
      data,
      { kind: 'vehicle', vehicle: FALCHION },
      opts({ locked: new Set([FALCHION]) }),
    )
    expect(locked.missing[0]).toContain('not unlocked')
    expect(locked.tasks.map((t) => t.kind)).toEqual(['deliver'])
  })
})

describe('recipe choice and helpers', () => {
  it('prefers world structures and only uses the MPF when allowed', () => {
    expect(chooseRecipe(data, '7.62mm', opts(), true)?.site).toMatchObject({
      iconTypes: [34],
    })
    const mpf = chooseRecipe(data, '7.62mm', opts({ allowMpf: true }), true)
    expect(mpf?.mpf).toBe(true)
    expect(mpf?.site).toMatchObject({ iconTypes: [51] })
    // Intermediates are never sent to the MPF.
    expect(
      chooseRecipe(data, '7.62mm', opts({ allowMpf: true }), false)?.mpf,
    ).toBe(false)
  })

  it('discounts MPF orders 10% per crate up to 50%', () => {
    expect(mpfCostFactor(1)).toBeCloseTo(0.9)
    expect(mpfCostFactor(3)).toBeCloseTo((0.9 + 0.8 + 0.7) / 3)
    expect(mpfCostFactor(9)).toBeCloseTo((0.9 + 0.8 + 0.7 + 0.6 + 0.5 * 5) / 9)
  })

  it('splits the run at an MPF order', () => {
    const req = expandRequirements(
      data,
      { kind: 'supplies', items: [{ item: '7.62mm', crates: 5 }] },
      opts({ allowMpf: true }),
    )
    const order = find(req.tasks, 'produce', '7.62mm')
    expect(order.splitsPhase).toBe(true)
    expect(order.inputs[0].qty).toBe(Math.ceil(80 * 5 * mpfCostFactor(5)))
  })

  it('treats an upgrade capability as including the base building', () => {
    const caps = new Set(['Metalworks Factory/Blast Furnace'])
    expect(hasCapability(caps, 'Metalworks Factory')).toBe(true)
    expect(hasCapability(caps, 'Metalworks Factory/Blast Furnace')).toBe(true)
    expect(hasCapability(caps, 'Metalworks Factory/Recycler')).toBe(false)
    expect(hasCapability(caps, 'Materials Factory')).toBe(false)
  })

  it('formats durations and distances for people', () => {
    expect(formatDuration(45)).toBe('45 s')
    expect(formatDuration(150)).toBe('2 min 30 s')
    expect(formatDuration(1500)).toBe('25 min')
    expect(formatDuration(3 * 3600 + 5 * 60)).toBe('3 h 05 min')
    expect(formatDistance(850)).toBe('850 m')
    expect(formatDistance(12_340)).toBe('12.3 km')
  })
})
