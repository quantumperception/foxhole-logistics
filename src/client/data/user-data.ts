// Everything the user enters lives in this browser. Each collection sits behind the same
// async Repository interface so shared (server) storage could replace it later.

import type { RailLink } from '#/shared/rail'
import { useSyncExternalStore } from 'react'
import { createLocalStore } from '../store/local-store'
import type { PinnedSite } from '#/shared/pinned-site'
import type { PlanOptions, PlanResponse } from '#/shared/planner/plan-entry'
import type { RunGoal } from '#/shared/planner/requirements'
import type { RouteVia } from '#/shared/planner/router'
import type { Stockpile } from '#/shared/stockpile/types'

export interface Repository<T extends { id: string }> {
  list: () => Promise<Array<T>>
  upsert: (item: T) => Promise<void>
  remove: (id: string) => Promise<void>
  replaceAll: (items: Array<T>) => Promise<void>
  subscribe: (listener: () => void) => () => void
  /** Synchronous view for React; the same data `list` resolves to. */
  snapshot: () => Array<T>
}

const EMPTY: Array<never> = []

export function createLocalRepository<T extends { id: string }>(
  key: string,
): Repository<T> {
  const store = createLocalStore<Array<T>>(key, EMPTY)
  return {
    list: () => Promise.resolve(store.get()),
    upsert: (item) => {
      const rest = store.get().filter((x) => x.id !== item.id)
      store.set([...rest, item])
      return Promise.resolve()
    },
    remove: (id) => {
      store.set(store.get().filter((x) => x.id !== id))
      return Promise.resolve()
    },
    replaceAll: (items) => {
      store.set(items)
      return Promise.resolve()
    },
    subscribe: store.subscribe,
    snapshot: store.get,
  }
}

export interface BlockedPointRecord {
  id: string
  shard: string
  warId: string
  wx: number
  wy: number
  /**
   * 'destroyed-bridge': the bridge nearest this point is down, and only it is cut.
   * Absent on plain road blocks.
   */
  kind?: 'destroyed-bridge'
}

export interface SavedRun {
  id: string
  shard: string
  warId: string
  name: string
  createdAt: number
  goal: RunGoal
  destinationId: string
  destinationLabel: string
  start: { wx: number; wy: number } | null
  transportName: string
  /** Absent on runs saved before ships could be turned off: they sailed. */
  useSea?: boolean
  /** Absent on runs saved before ship choice: the default ship. */
  shipName?: string
  /** Absent on runs saved before rail: trains were not used. */
  useRail?: boolean
  /** Flatbed cars the train pulls; absent: the default count. */
  trainCars?: number
  options: PlanOptions
  plan: PlanResponse
  /** Task ids of steps ticked off. */
  done: Array<string>
  /** Legs dragged onto other roads; absent when none were. */
  vias?: Array<RouteVia>
}

export const stockpileRepo = createLocalRepository<Stockpile>(
  'foxmap:stockpiles:v1',
)
export const pinnedSiteRepo = createLocalRepository<PinnedSite>(
  'foxmap:pinned-sites:v1',
)
export const blockedPointRepo = createLocalRepository<BlockedPointRecord>(
  'foxmap:blocked-points:v1',
)
export const runRepo = createLocalRepository<SavedRun>('foxmap:runs:v1')
export const railLinkRepo = createLocalRepository<RailLink>(
  'foxmap:rail-links:v1',
)

export function useRepository<T extends { id: string }>(
  repo: Repository<T>,
): Array<T> {
  return useSyncExternalStore(repo.subscribe, repo.snapshot, () => EMPTY)
}

export const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

interface Backup {
  app: 'foxhole-logistics'
  schema: 1
  exportedAt: number
  stockpiles: Array<Stockpile>
  pinnedSites: Array<PinnedSite>
  blockedPoints: Array<BlockedPointRecord>
  runs: Array<SavedRun>
  /** Absent in backups made before rail. */
  railLinks?: Array<RailLink>
}

export function exportBackup(): string {
  const backup: Backup = {
    app: 'foxhole-logistics',
    schema: 1,
    exportedAt: Date.now(),
    stockpiles: stockpileRepo.snapshot(),
    pinnedSites: pinnedSiteRepo.snapshot(),
    blockedPoints: blockedPointRepo.snapshot(),
    runs: runRepo.snapshot(),
    railLinks: railLinkRepo.snapshot(),
  }
  return JSON.stringify(backup)
}

/** Merges a backup into this browser's data (same ids are replaced). Returns the count. */
export async function importBackup(json: string): Promise<number> {
  const parsed = JSON.parse(json) as Partial<Backup>
  if (parsed.app !== 'foxhole-logistics' || parsed.schema !== 1) {
    throw new Error('This file is not a Foxhole Logistics backup.')
  }
  let count = 0
  const merge = async <T extends { id: string }>(
    repo: Repository<T>,
    items: Array<T> | undefined,
  ) => {
    if (!Array.isArray(items)) return
    const incoming = items.filter((i) => typeof i.id === 'string')
    const ids = new Set(incoming.map((i) => i.id))
    await repo.replaceAll([
      ...repo.snapshot().filter((x) => !ids.has(x.id)),
      ...incoming,
    ])
    count += incoming.length
  }
  await merge(stockpileRepo, parsed.stockpiles)
  await merge(pinnedSiteRepo, parsed.pinnedSites)
  await merge(blockedPointRepo, parsed.blockedPoints)
  await merge(runRepo, parsed.runs)
  await merge(railLinkRepo, parsed.railLinks)
  return count
}
