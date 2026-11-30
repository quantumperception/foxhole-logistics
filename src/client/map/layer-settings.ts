// Which map layers are drawn. Per-browser convenience, kept in localStorage.

import { useSyncExternalStore } from 'react'
import { createLocalStore } from '../store/local-store'

export interface MapLayerSettings {
  /** Town cells shaded by the team holding them. */
  territory: boolean
  /** Thin lines between town cells. */
  territoryBorders: boolean
  hexBorders: boolean
  townNames: boolean
  localities: boolean
  structures: boolean
  victoryBases: boolean
  grid: boolean
  /** Road graph traced from the region art (the one the planner routes on). */
  tracedRoads: boolean
  /** Bridges found in the traced roads, destroyed ones in red. */
  bridges: boolean
  /** The user's rail links and the track being drawn. */
  rail: boolean
  /** Selected Improved Map Mod base layer folder, or null for the region art. */
  immBase: string | null
  /** Selected Improved Map Mod overlay folders. */
  immOverlays: Array<string>
}

export const DEFAULT_LAYERS: MapLayerSettings = {
  territory: true,
  territoryBorders: true,
  hexBorders: true,
  townNames: true,
  localities: true,
  structures: true,
  victoryBases: true,
  grid: false,
  tracedRoads: false,
  bridges: true,
  rail: true,
  immBase: null,
  immOverlays: [],
}

const store = createLocalStore<Partial<MapLayerSettings>>(
  'foxmap:layers:v1',
  {},
)

let snapshot: MapLayerSettings = DEFAULT_LAYERS
let snapshotSource: unknown = null

function current(): MapLayerSettings {
  const raw = store.get()
  if (raw !== snapshotSource) {
    snapshotSource = raw
    snapshot = { ...DEFAULT_LAYERS, ...raw }
  }
  return snapshot
}

// Notified when saving fails, so the toggle still applies for this page view.
const localListeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  localListeners.add(listener)
  const unsubscribe = store.subscribe(listener)
  return () => {
    localListeners.delete(listener)
    unsubscribe()
  }
}

export const layerStore = {
  get: current,
  patch(p: Partial<MapLayerSettings>) {
    try {
      store.set({ ...current(), ...p })
    } catch {
      // Storage full or blocked. store.set already holds the new value in memory; it just
      // could not persist or notify.
      localListeners.forEach((l) => l())
    }
  },
  subscribe,
}

export function useMapLayers(): MapLayerSettings {
  return useSyncExternalStore(subscribe, current, () => DEFAULT_LAYERS)
}
