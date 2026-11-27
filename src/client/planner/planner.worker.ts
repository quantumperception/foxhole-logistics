/// <reference lib="webworker" />
// Runs the planner off the main thread. The road graph is fetched once; when it is absent
// (public builds ship without it) plans fall back to straight-line legs.

import recipes from '#/shared/data/recipes.json'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { buildGraph, parseRoads } from '#/shared/planner/road-graph'
import type {
  PlanRequest,
  PlanResponse,
  PlannerCache,
} from '#/shared/planner/plan-entry'
import type { RecipeData } from '#/shared/planner/recipe-types'

export interface PlannerMessage {
  id: number
  request: PlanRequest
}

export type PlannerReply =
  | { id: number; ok: true; plan: PlanResponse; ms: number }
  | { id: number; ok: false; error: string }

const data = recipes as unknown as RecipeData
let cachePromise: Promise<PlannerCache> | null = null

async function loadCache(): Promise<PlannerCache> {
  try {
    const res = await fetch('/map/roads.bin')
    if (!res.ok) return createPlannerCache(null)
    const type = res.headers.get('content-type') ?? ''
    // A missing file can come back as the app's HTML shell; that is not a road graph.
    if (type.includes('text/html')) return createPlannerCache(null)
    return createPlannerCache(buildGraph(parseRoads(await res.arrayBuffer())))
  } catch {
    return createPlannerCache(null)
  }
}

self.onmessage = async (event: MessageEvent<PlannerMessage>) => {
  const { id, request } = event.data
  try {
    cachePromise ??= loadCache()
    const cache = await cachePromise
    const started = performance.now()
    const plan = planRequest(data, cache, request)
    const reply: PlannerReply = {
      id,
      ok: true,
      plan,
      ms: Math.round(performance.now() - started),
    }
    self.postMessage(reply)
  } catch (err) {
    const reply: PlannerReply = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Planning failed.',
    }
    self.postMessage(reply)
  }
}
