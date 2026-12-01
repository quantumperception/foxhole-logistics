/**
 * Cookieless usage counts through Umami Cloud (ADR 0005). Tracking is on only when the
 * build sets VITE_UMAMI_WEBSITE_ID, so local dev and forks send nothing. Events carry
 * feature names and coarse options only, never what the user typed or imported.
 */

import type { RunGoal } from '#/shared/planner/requirements'

const websiteId: string | undefined = import.meta.env.VITE_UMAMI_WEBSITE_ID

/** The Umami tracker tag for the document head; empty when tracking is off. */
export const analyticsScripts: Array<Record<string, string | boolean>> =
  websiteId
    ? [
        {
          src: 'https://cloud.umami.is/script.js',
          defer: true,
          'data-website-id': websiteId,
          // Visitors who ask not to be tracked are not counted.
          'data-do-not-track': 'true',
        },
      ]
    : []

type AnalyticsEvent =
  | { name: 'plan-run'; data: { goal: RunGoal['kind'] } }
  | { name: 'stockpile-imported'; data: { newSite: boolean } }
  | { name: 'site-pinned'; data?: undefined }
  | { name: 'shard-changed'; data: { shard: string } }
  | { name: 'tour'; data: { completed: boolean } }
  | { name: 'leg-rerouted'; data: { cleared: boolean } }

declare global {
  interface Window {
    umami?: {
      track: (name: string, data?: Record<string, string | boolean>) => void
    }
  }
}

/** Counts one use of a feature. A no-op until the tracker has loaded, or when blocked. */
export function track(event: AnalyticsEvent): void {
  try {
    window.umami?.track(event.name, event.data)
  } catch {
    // Analytics must never break the app.
  }
}
