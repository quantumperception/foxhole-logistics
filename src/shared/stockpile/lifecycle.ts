// What happens to imported stockpiles as the war moves on, and which ones the planner
// may use. Pure: callers persist the returned changes.

import { rebindByAnchor } from '../structure-key'
import type { MapStructure } from '../map-model'
import type { Snapshot } from '../snapshot-types'
import type { TeamId } from '../warapi-types'
import type { PickupSource } from '../planner/requirements'
import type { Stockpile } from './types'

export type StockpileState =
  | 'current'
  /** From another war or shard: hidden from the map, offered for purging. */
  | 'archived'
  /** The structure changed hands since import. */
  | 'invalidated'
  /** The structure is not on the map right now (not persisted: may come back). */
  | 'missing'

export interface Reconciled {
  stockpile: Stockpile
  state: StockpileState
}

export interface ReconcileResult {
  stockpiles: Array<Reconciled>
  /** Stockpiles whose stored record must be updated (rebinding, invalidation). */
  changed: Array<Stockpile>
}

export function reconcile(
  stockpiles: ReadonlyArray<Stockpile>,
  snapshot: Snapshot,
  structures: ReadonlyArray<MapStructure>,
  pinnedSiteIds: ReadonlySet<string>,
  now: number,
): ReconcileResult {
  const byKey = new Map(structures.map((s) => [s.key, s]))
  const out: Array<Reconciled> = []
  const changed: Array<Stockpile> = []
  for (const original of stockpiles) {
    let sp = original
    if (sp.shard !== snapshot.shard || sp.warId !== snapshot.war?.warId) {
      out.push({ stockpile: sp, state: 'archived' })
      continue
    }
    if (sp.invalidated) {
      out.push({ stockpile: sp, state: 'invalidated' })
      continue
    }
    if (sp.anchor === null) {
      out.push({
        stockpile: sp,
        state: pinnedSiteIds.has(sp.siteId) ? 'current' : 'missing',
      })
      continue
    }
    let structure = byKey.get(sp.siteId)
    if (!structure) {
      const anchor = sp.anchor
      const moved = rebindByAnchor(
        anchor,
        structures.filter((s) => s.region === anchor.region),
      )
      if (moved) {
        sp = { ...sp, siteId: moved.key }
        changed.push(sp)
        structure = moved
      }
    }
    if (!structure) {
      out.push({ stockpile: sp, state: 'missing' })
      continue
    }
    // A region that failed to refresh proves nothing about ownership.
    if (!structure.regionStale && structure.team !== sp.teamAtImport) {
      sp = {
        ...sp,
        invalidated: {
          reason: 'owner-changed',
          at: now,
          newTeam: structure.team,
        },
      }
      changed.push(sp)
      out.push({ stockpile: sp, state: 'invalidated' })
      continue
    }
    out.push({ stockpile: sp, state: 'current' })
  }
  return { stockpiles: out, changed }
}

export type Freshness = 'fresh' | 'aging' | 'expired'

export function freshness(
  importedAt: number,
  now: number,
  freshHours: number,
  maxHours: number,
): Freshness {
  const hours = (now - importedAt) / 3_600_000
  if (hours <= freshHours) return 'fresh'
  return hours <= maxHours ? 'aging' : 'expired'
}

export function formatAge(importedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - importedAt) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}

/**
 * Stock the planner may pull from: current stockpiles of the player's faction that are
 * not too old. Quantities are converted to individual units.
 */
export function pickupSources(args: {
  stockpiles: ReadonlyArray<Reconciled>
  faction: Exclude<TeamId, 'NONE'>
  now: number
  freshHours: number
  maxHours: number
  crateCapacity: (item: string) => number | null
  siteLabel: (siteId: string) => string
}): { sources: Array<PickupSource>; aging: Array<string> } {
  const sources: Array<PickupSource> = []
  const aging = new Set<string>()
  for (const { stockpile: sp, state } of args.stockpiles) {
    if (state !== 'current' || sp.teamAtImport !== args.faction) continue
    const age = freshness(
      sp.importedAt,
      args.now,
      args.freshHours,
      args.maxHours,
    )
    if (age === 'expired') continue
    const label = `${args.siteLabel(sp.siteId)} (${sp.name || 'stockpile'})`
    for (const item of sp.items) {
      if (item.code === null || item.quantity <= 0) continue
      const units = item.crated
        ? item.quantity * (args.crateCapacity(item.name) ?? 1)
        : item.quantity
      sources.push({ item: item.name, units, siteId: sp.siteId, label })
      if (age === 'aging') aging.add(label)
    }
  }
  return { sources, aging: [...aging] }
}
