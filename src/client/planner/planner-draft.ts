// The run being put together on the Plan tab, and the latest run planned but not saved.
// Both live in sessionStorage (ADR 0008): they survive tab switches and a reload, but stay
// in this browser tab and never go into a link.

import { useSyncExternalStore } from 'react'
import { createLocalStore } from '../store/local-store'
import type { SavedRun } from '../data/user-data'
import type { ItemCategoryId } from '#/shared/planner/item-options'
import type { Faction } from '#/shared/planner/requirements'
import type { VehicleCategoryId } from '#/shared/planner/vehicle-options'

export interface PlannerDraft {
  /** Items differ by faction: a draft made for the other side is not reused. */
  faction: Faction | null
  mode: 'supplies' | 'vehicle'
  items: Array<{ item: string; crates: number }>
  selectedItem: string | null
  cratesInput: string
  vehicle: string
  /** Supplies the vehicle is loaded with: a stocked vehicle run. */
  cargo: Array<{ item: string; crates: number }>
  /** The vehicle drives itself once it exists; ships always sail themselves. */
  selfDeliver: boolean
  transportName: string
  craftFromScratch: boolean
  stockOnly: boolean
  deadlineInput: string
  query: string
  category: ItemCategoryId | null
  vehicleQuery: string
  vehicleCategory: VehicleCategoryId | null
}

export const EMPTY_DRAFT: PlannerDraft = {
  faction: null,
  mode: 'supplies',
  items: [],
  selectedItem: null,
  cratesInput: '10',
  vehicle: '',
  cargo: [],
  selfDeliver: false,
  transportName: '',
  craftFromScratch: false,
  stockOnly: false,
  deadlineInput: '',
  query: '',
  category: null,
  vehicleQuery: '',
  vehicleCategory: null,
}

const session = typeof window === 'undefined' ? null : window.sessionStorage

const draftStore = createLocalStore<PlannerDraft>(
  'foxmap:planner-draft:v1',
  EMPTY_DRAFT,
  session,
)

const safeSet = <T>(set: (v: T) => void, value: T) => {
  try {
    set(value)
  } catch {
    // Storage full or blocked: keep going without remembering it.
  }
}

export const plannerDraftStore = {
  get: draftStore.get,
  /** Changes the draft for this faction, starting afresh if it was the other side's. */
  patch: (faction: Faction, p: Partial<PlannerDraft>) => {
    const prev = draftStore.get()
    const base = prev.faction === faction ? prev : { ...EMPTY_DRAFT, faction }
    safeSet(draftStore.set, { ...EMPTY_DRAFT, ...base, ...p, faction })
  },
  subscribe: draftStore.subscribe,
}

/** The draft for this faction (empty when the stored one was for the other side). */
export function usePlannerDraft(faction: Faction): PlannerDraft {
  const draft = useSyncExternalStore(
    draftStore.subscribe,
    draftStore.get,
    () => EMPTY_DRAFT,
  )
  return draft.faction === faction ? { ...EMPTY_DRAFT, ...draft } : EMPTY_DRAFT
}

const unsavedStore = createLocalStore<SavedRun | null>(
  'foxmap:unsaved-run:v1',
  null,
  session,
)

/** The latest run planned and not saved, so a reload does not lose it. */
export const unsavedRunStore = {
  get: unsavedStore.get,
  set: (run: SavedRun | null) => safeSet(unsavedStore.set, run),
}
