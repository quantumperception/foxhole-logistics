// Layout preferences of this browser: sidebar width and which sections are open.

import { useSyncExternalStore } from 'react'
import { createLocalStore } from './store/local-store'

export interface UiPrefs {
  sidebarWidth: number
  /** War details (shard, casualties) shown under the war line. */
  warDetailsOpen: boolean
  /** The planner's transport and options section is expanded. */
  plannerOptionsOpen: boolean
}

export const SIDEBAR_DEFAULT_WIDTH = 320
export const SIDEBAR_MIN_WIDTH = 280
export const SIDEBAR_MAX_WIDTH = 640

export const DEFAULT_UI_PREFS: UiPrefs = {
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  warDetailsOpen: false,
  plannerOptionsOpen: false,
}

const store = createLocalStore<Partial<UiPrefs>>('foxmap:ui:v1', {})

let snapshot: UiPrefs = DEFAULT_UI_PREFS
let snapshotSource: unknown = null

function current(): UiPrefs {
  const raw = store.get()
  if (raw !== snapshotSource) {
    snapshotSource = raw
    snapshot = { ...DEFAULT_UI_PREFS, ...raw }
  }
  return snapshot
}

export const uiPrefsStore = {
  get: current,
  patch: (p: Partial<UiPrefs>) => {
    try {
      store.set({ ...current(), ...p })
    } catch {
      // Storage full or blocked: the preference just is not remembered.
    }
  },
  subscribe: store.subscribe,
}

/** One preference; the component re-renders only when that value changes. */
export function useUiPref<TKey extends keyof UiPrefs>(
  key: TKey,
): UiPrefs[TKey] {
  return useSyncExternalStore(
    store.subscribe,
    () => current()[key],
    () => DEFAULT_UI_PREFS[key],
  )
}

/** Width the sidebar may take in this window. */
export function clampSidebarWidth(width: number, viewport: number): number {
  const max = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, viewport * 0.6),
  )
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN_WIDTH), max))
}
