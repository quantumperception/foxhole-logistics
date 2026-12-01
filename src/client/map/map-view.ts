// Where the map looks. Kept outside React so a pan or zoom frame re-renders only the map,
// never the app shell around it; anything else reads just the slice it needs.

import { useSyncExternalStore } from 'react'
import { LinearInterpolator } from '@deck.gl/core'

export interface MapViewState {
  target: [number, number, number]
  zoom: number
}

/** A view state deck.gl animates to instead of jumping. */
type ViewProps = MapViewState & {
  transitionDuration?: number
  transitionInterpolator?: LinearInterpolator
  transitionEasing?: (t: number) => number
}

export const INITIAL_VIEW: MapViewState = { target: [0, 0, 0], zoom: -3 }
export const MIN_ZOOM = -4
export const MAX_ZOOM = 2.5

const FLY_MS = 450
const INTERPOLATOR = new LinearInterpolator(['target', 'zoom'])
const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

let state: ViewProps = INITIAL_VIEW
const listeners = new Set<() => void>()

function emit(next: ViewProps) {
  state = next
  listeners.forEach((l) => l())
}

function animateTo(view: MapViewState) {
  emit({
    target: view.target,
    zoom: clampZoom(view.zoom),
    transitionDuration: FLY_MS,
    transitionInterpolator: INTERPOLATOR,
    transitionEasing: easeInOut,
  })
}

export const mapView = {
  get: (): ViewProps => state,
  /**
   * Frames from deck.gl (drags, wheel, and each step of a transition). The transition
   * props are dropped: deck.gl recognises its own in-progress frames and keeps animating.
   */
  set: (v: MapViewState) => emit({ target: v.target, zoom: v.zoom }),
  /** Moves without animating, e.g. to a linked site on first load. */
  jumpTo: (pos: { wx: number; wy: number }, minZoom = -1) =>
    emit({
      target: [pos.wx, pos.wy, 0],
      zoom: clampZoom(Math.max(state.zoom, minZoom)),
    }),
  /** Glides to a point, zooming in to at least `minZoom`. */
  flyTo: (pos: { wx: number; wy: number }, minZoom = -1) =>
    animateTo({
      target: [pos.wx, pos.wy, 0],
      zoom: Math.max(state.zoom, minZoom),
    }),
  /** One zoom step in (+1) or out (-1) around the current centre. */
  zoomBy: (delta: number) =>
    animateTo({ target: state.target, zoom: state.zoom + delta }),
  /** Back to the whole world. */
  reset: () => animateTo(INITIAL_VIEW),
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

export function useMapView(): ViewProps {
  return useSyncExternalStore(mapView.subscribe, mapView.get, mapView.get)
}

/** True while zoomed in at least this far; re-renders only when that flips. */
export function useZoomAtLeast(zoom: number): boolean {
  const get = () => state.zoom >= zoom
  return useSyncExternalStore(mapView.subscribe, get, get)
}
