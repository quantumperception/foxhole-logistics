// First-visit tour state and card placement. Per-browser convenience, kept in localStorage.

import { useSyncExternalStore } from 'react'
import { createLocalStore } from '../store/local-store'

/**
 * Raise this when the tour changes enough that returning visitors should see it again.
 * Only first-ever visitors get the feedback dialog after it.
 */
export const TOUR_VERSION = 1

export interface OnboardingState {
  /** Highest tour version this browser has finished or skipped; 0 = never seen. */
  seenVersion: number
}

const DEFAULT_STATE: OnboardingState = { seenVersion: 0 }

const store = createLocalStore<OnboardingState>(
  'foxmap:onboarding:v1',
  DEFAULT_STATE,
)

export const onboardingStore = {
  get: store.get,
  markSeen: () => {
    try {
      store.set({ seenVersion: TOUR_VERSION })
    } catch {
      // Storage full or blocked: the tour shows again next visit, which is harmless.
    }
  },
  subscribe: store.subscribe,
}

export function useOnboarding(): OnboardingState {
  return useSyncExternalStore(store.subscribe, store.get, () => DEFAULT_STATE)
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

const GAP = 14
const MARGIN = 12

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, Math.max(lo, hi)))

/**
 * Where the tour card goes: right of the highlighted element, else below, else above.
 * When none fits (a target as big as the map) or there is no target, it is centred on the
 * target or the viewport. Always kept inside the viewport.
 */
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const maxLeft = viewport.width - card.width - MARGIN
  const maxTop = viewport.height - card.height - MARGIN
  if (target) {
    const right = target.left + target.width + GAP
    if (right <= maxLeft) {
      return { left: right, top: clamp(target.top, MARGIN, maxTop) }
    }
    const below = target.top + target.height + GAP
    if (below <= maxTop) {
      return { left: clamp(target.left, MARGIN, maxLeft), top: below }
    }
    const above = target.top - GAP - card.height
    if (above >= MARGIN) {
      return { left: clamp(target.left, MARGIN, maxLeft), top: above }
    }
  }
  const area = target ?? {
    left: 0,
    top: 0,
    width: viewport.width,
    height: viewport.height,
  }
  return {
    left: clamp(
      Math.round(area.left + (area.width - card.width) / 2),
      MARGIN,
      maxLeft,
    ),
    top: clamp(
      Math.round(area.top + (area.height - card.height) / 2),
      MARGIN,
      maxTop,
    ),
  }
}
