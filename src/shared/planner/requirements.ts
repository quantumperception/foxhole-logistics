// Expands a run goal into the tasks needed to fulfil it, down to raw resources:
//   20 crates of 7.62mm -> produce at a Factory <- 1,600 Basic Materials at a Refinery
//                       <- 3,200 Salvage gathered at a field.
// Pure: no routing, no site choice. The optimiser places tasks at sites afterwards.

import {
  MPF_SOURCE,
  capabilityOf,
  gatherSiteKind,
  hasCapability,
  isWorldSource,
  rawResource,
  siteKindFor,
} from './site-kinds'
import {
  HAMMER_BUILD_SEC,
  PHASE_SPLIT_SEC,
  RAW_UNITS_PER_SLOT,
  gatherSeconds,
} from './timing'
import type { ItemQty, RecipeData, RecipeRow } from './recipe-types'
import type { SiteKind } from './site-kinds'
import type { GatherMethod } from './timing'

export type Faction = 'WARDENS' | 'COLONIALS'

export interface SupplyLine {
  item: string
  crates: number
}

export type RunGoal =
  | { kind: 'supplies'; items: Array<SupplyLine> }
  | {
      kind: 'vehicle'
      vehicle: string
      /** Supplies the vehicle arrives loaded with: a stocked vehicle run. */
      cargo?: Array<SupplyLine>
    }

/** The supplies a run delivers: a supplies run's items, or a stocked vehicle's cargo. */
export function goalSupplies(goal: RunGoal): Array<SupplyLine> {
  return (goal.kind === 'supplies' ? goal.items : (goal.cargo ?? [])).filter(
    (g) => g.crates > 0,
  )
}

export type TaskKind = 'gather' | 'produce' | 'pickup' | 'deliver'

export interface Task {
  id: string
  kind: TaskKind
  item: string
  /** Amount produced, gathered or picked up, in `unit`s. */
  qty: number
  unit: 'units' | 'crates' | 'vehicles'
  /** The same amount in individual items (crates expanded). */
  units: number
  site: SiteKind
  /** Tasks whose output this task consumes. */
  dependsOn: Array<string>
  /** What has to be brought to the site for this task. */
  inputs: Array<ItemQty>
  /** Active time at the site: gathering, or waiting on a production timer. */
  durationSec: number
  /** Timer is long enough that the run is split into phases here. */
  splitsPhase: boolean
  /** Duration or cost is an estimate rather than data. */
  estimate: boolean
  /** Inventory slots the output takes while being hauled. */
  cargoSlots: number
  recipe: RecipeRow | null
  /** A specific site to use (a stockpile to pick up from). */
  fixedSiteId?: string
}

/** Units of an item available at one site, e.g. from an imported stockpile. */
export interface PickupSource {
  item: string
  units: number
  siteId: string
  label: string
}

export interface ExpandOptions {
  faction: Faction
  gatherMethod: GatherMethod
  allowMines: boolean
  allowMpf: boolean
  /** Items and vehicles the user marked as not unlocked by tech. */
  locked: ReadonlySet<string>
  /** Capabilities across all pinned sites, e.g. "Small Assembly Station/Tank Factory". */
  pinnedCapabilities: ReadonlySet<string>
  /** Stock to take instead of producing. Each source is used up to its `units`. */
  pickups?: ReadonlyArray<PickupSource>
}

export interface Requirements {
  tasks: Array<Task>
  /** Id of the final deliver task. */
  deliverId: string
  warnings: Array<string>
  /** Reasons the plan cannot be completed as is (no recipe, locked, no facility pinned). */
  missing: Array<string>
  /** Raw resources to gather, after pickups. */
  rawTotals: Array<ItemQty>
}

const factionOk = (r: RecipeRow, faction: Faction) =>
  r.faction === 'BOTH' || r.faction === faction

/** Items per crate, from any recipe that produces the item. */
export function crateCapacity(data: RecipeData, item: string): number | null {
  for (const r of data.recipes) {
    if (r.output === item && r.crateCapacity) return r.crateCapacity
  }
  return null
}

/** MPF cost: each successive crate in an order is 10% cheaper, capped at 50% off. */
export function mpfCostFactor(crates: number): number {
  let total = 0
  for (let i = 1; i <= crates; i++) total += 1 - Math.min(0.5, 0.1 * i)
  return crates > 0 ? total / crates : 1
}

interface Choice {
  recipe: RecipeRow
  site: SiteKind
  /** False when the recipe needs a facility nobody has pinned. */
  available: boolean
  mpf: boolean
}

export function chooseRecipe(
  data: RecipeData,
  item: string,
  opts: ExpandOptions,
  wantMpf: boolean,
): Choice | null {
  const candidates = data.recipes.filter(
    (r) =>
      r.output === item &&
      factionOk(r, opts.faction) &&
      // Self-consuming recipes (repairs, recycling of the same thing) never make progress.
      !r.inputs.some((i) => i.item === item),
  )
  if (candidates.length === 0) return null
  const byRank = (a: RecipeRow, b: RecipeRow) => a.rank - b.rank

  const world = candidates.filter((r) => isWorldSource(r.source)).sort(byRank)
  if (world.length > 0) {
    const recipe = world[0]
    const mpf = wantMpf && opts.allowMpf && recipe.mpfable
    return {
      recipe,
      site: mpf
        ? siteKindFor(MPF_SOURCE, null)
        : siteKindFor(recipe.source, recipe.category),
      available: true,
      mpf,
    }
  }
  const facility = candidates.sort(byRank)
  const pinned = facility.find((r) =>
    hasCapability(opts.pinnedCapabilities, capabilityOf(r.source, r.category)),
  )
  const recipe = pinned ?? facility[0]
  return {
    recipe,
    site: siteKindFor(recipe.source, recipe.category),
    available: pinned !== undefined,
    mpf: false,
  }
}

export function expandRequirements(
  data: RecipeData,
  goal: RunGoal,
  opts: ExpandOptions,
): Requirements {
  const warnings: Array<string> = []
  const missing: Array<string> = []
  const vehicleNames = new Set(data.vehicles.map((v) => v.name))

  // Demand per item in individual units (vehicles count as units).
  const demand = new Map<string, number>()
  const goalItems: Array<string> = []
  if (goal.kind === 'vehicle') {
    demand.set(goal.vehicle, 1)
    goalItems.push(goal.vehicle)
  }
  const supplies = goalSupplies(goal)
  for (const g of supplies) {
    const cap = crateCapacity(data, g.item) ?? 1
    demand.set(g.item, (demand.get(g.item) ?? 0) + g.crates * cap)
    if (!goalItems.includes(g.item)) goalItems.push(g.item)
  }

  // Pass 1: pick a recipe per item and compute each item's depth (longest path from a
  // goal), so demand can be totalled before an item is expanded.
  const choices = new Map<string, Choice | null>()
  const depth = new Map<string, number>()
  const visiting = new Set<string>()
  const cyclic = new Set<string>()
  const visit = (item: string, d: number) => {
    if ((depth.get(item) ?? -1) >= d) return
    if (visiting.has(item)) {
      cyclic.add(item)
      return
    }
    depth.set(item, d)
    if (rawResource(item)) return
    if (!choices.has(item)) {
      choices.set(
        item,
        chooseRecipe(data, item, opts, goalItems.includes(item)),
      )
    }
    const choice = choices.get(item)
    if (!choice) return
    visiting.add(item)
    for (const input of choice.recipe.inputs) visit(input.item, d + 1)
    if (choice.recipe.inputVehicle) visit(choice.recipe.inputVehicle, d + 1)
    visiting.delete(item)
  }
  for (const item of goalItems) visit(item, 0)
  for (const item of cyclic) {
    missing.push(`${item} can only be made from itself in the recipe data.`)
  }

  // Pass 2: expand items shallowest first, accumulating demand on their inputs.
  const tasks: Array<Task> = []
  const producers = new Map<string, Array<string>>()
  const consumers = new Map<string, Array<Task>>()
  const pickupLeft = (opts.pickups ?? []).map((p) => ({ ...p }))
  const rawTotals: Array<ItemQty> = []
  let seq = 0
  const nextId = (prefix: string) => `${prefix}${++seq}`
  const addProducer = (item: string, id: string) => {
    const list = producers.get(item)
    if (list) list.push(id)
    else producers.set(item, [id])
  }
  const addConsumer = (item: string, task: Task) => {
    const list = consumers.get(item)
    if (list) list.push(task)
    else consumers.set(item, [task])
  }

  const ordered = [...depth.entries()].sort((a, b) => a[1] - b[1])
  for (const [item] of ordered) {
    let units = demand.get(item) ?? 0
    if (units <= 0) continue
    const isVehicle = vehicleNames.has(item)
    const cap = crateCapacity(data, item)

    // Take what stock is on offer before producing anything.
    for (const p of pickupLeft) {
      if (p.item !== item || p.units <= 0 || units <= 0) continue
      const take = Math.min(p.units, units)
      p.units -= take
      units -= take
      const crates = cap ? take / cap : null
      const task: Task = {
        id: nextId('pickup'),
        kind: 'pickup',
        item,
        qty: crates !== null && Number.isInteger(crates) ? crates : take,
        unit: crates !== null && Number.isInteger(crates) ? 'crates' : 'units',
        units: take,
        site: { type: 'pinned', capability: 'stockpile', label: p.label },
        dependsOn: [],
        inputs: [],
        durationSec: 0,
        splitsPhase: false,
        estimate: false,
        cargoSlots: isVehicle ? 0 : Math.ceil(cap ? take / cap : take / 100),
        recipe: null,
        fixedSiteId: p.siteId,
      }
      tasks.push(task)
      addProducer(item, task.id)
    }
    if (units <= 0) continue

    if (opts.locked.has(item)) {
      missing.push(`${item} is marked as not unlocked by tech.`)
      continue
    }

    const raw = rawResource(item)
    if (raw) {
      const site = gatherSiteKind(raw, opts.allowMines)
      if (
        site.type === 'pinned' &&
        !opts.pinnedCapabilities.has(site.capability)
      ) {
        missing.push(`${item} needs a pinned site with ${site.label}.`)
      }
      const task: Task = {
        id: nextId('gather'),
        kind: 'gather',
        item,
        qty: units,
        unit: 'units',
        units,
        site,
        dependsOn: [],
        inputs: [],
        durationSec: gatherSeconds(units, opts.gatherMethod),
        splitsPhase: false,
        estimate: true,
        cargoSlots: Math.ceil(units / RAW_UNITS_PER_SLOT),
        recipe: null,
      }
      tasks.push(task)
      addProducer(item, task.id)
      rawTotals.push({ item, qty: units })
      continue
    }

    const choice = choices.get(item)
    if (!choice || cyclic.has(item)) {
      if (!choice) missing.push(`No recipe found for ${item}.`)
      continue
    }
    const { recipe } = choice
    if (!choice.available) {
      missing.push(
        `${item} needs a ${choice.site.label}: pin a site that has one.`,
      )
    }

    const perBatch = recipe.crate
      ? recipe.outputQty * (recipe.crateCapacity ?? 1)
      : recipe.outputQty
    const batches = Math.ceil(units / perBatch)
    const costFactor = choice.mpf ? mpfCostFactor(batches) : 1
    const inputs = recipe.inputs.map((i) => ({
      item: i.item,
      qty: Math.ceil(i.qty * batches * costFactor),
    }))
    for (const input of inputs) {
      demand.set(input.item, (demand.get(input.item) ?? 0) + input.qty)
    }
    if (recipe.inputVehicle) {
      demand.set(
        recipe.inputVehicle,
        (demand.get(recipe.inputVehicle) ?? 0) + batches,
      )
    }

    // MPF timers are not in the data; they are long, so the run always splits there.
    const timer = recipe.hammer
      ? HAMMER_BUILD_SEC * batches
      : (recipe.timeSec ?? 0) * batches
    const splitsPhase = choice.mpf || timer > PHASE_SPLIT_SEC
    const task: Task = {
      id: nextId('produce'),
      kind: 'produce',
      item,
      qty: batches * recipe.outputQty,
      unit: isVehicle ? 'vehicles' : recipe.crate ? 'crates' : 'units',
      units: batches * perBatch,
      site: choice.site,
      dependsOn: [],
      inputs: recipe.inputVehicle
        ? [...inputs, { item: recipe.inputVehicle, qty: batches }]
        : inputs,
      durationSec: timer,
      splitsPhase,
      estimate: recipe.hammer || choice.mpf,
      cargoSlots: isVehicle
        ? 0
        : recipe.crate
          ? batches * recipe.outputQty
          : Math.ceil((batches * recipe.outputQty) / (cap ?? 100)),
      recipe,
    }
    tasks.push(task)
    addProducer(item, task.id)
    for (const input of task.inputs) addConsumer(input.item, task)
    if (choice.mpf) {
      warnings.push(
        `${item} is ordered at a Mass Production Factory: its timer is not in the data, so the run pauses there.`,
      )
    }
    if (recipe.power) {
      warnings.push(
        `${item} needs ${recipe.power} MW of power at the facility.`,
      )
    }
  }

  // Wire dependencies now that every item's producers are known.
  for (const [item, list] of consumers) {
    const ids = producers.get(item) ?? []
    for (const task of list) {
      for (const id of ids) {
        if (!task.dependsOn.includes(id)) task.dependsOn.push(id)
      }
    }
  }

  const deliver: Task = {
    id: nextId('deliver'),
    kind: 'deliver',
    item: goal.kind === 'vehicle' ? goal.vehicle : 'Supplies',
    qty:
      goal.kind === 'vehicle' ? 1 : supplies.reduce((n, g) => n + g.crates, 0),
    unit: goal.kind === 'vehicle' ? 'vehicles' : 'crates',
    units: 0,
    site: { type: 'pinned', capability: 'destination', label: 'Destination' },
    dependsOn: goalItems.flatMap((i) => producers.get(i) ?? []),
    // A vehicle comes first, then the supplies it is loaded with.
    inputs: [
      ...(goal.kind === 'vehicle' ? [{ item: goal.vehicle, qty: 1 }] : []),
      ...supplies.map((g) => ({ item: g.item, qty: g.crates })),
    ],
    durationSec: 0,
    splitsPhase: false,
    estimate: false,
    cargoSlots: 0,
    recipe: null,
  }
  tasks.push(deliver)

  if (tasks.some((t) => t.kind === 'gather')) {
    warnings.push('Gathering times are estimates based on your gather method.')
  }
  return { tasks, deliverId: deliver.id, warnings, missing, rawTotals }
}
