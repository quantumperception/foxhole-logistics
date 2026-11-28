/// <reference lib="webworker" />
// Runs the planner off the main thread. The road and sea graphs (both traced from the
// region art) are fetched once; if the road graph fails to load, plans fall back to
// straight-line legs, and without the sea graph plans stay on land.

import { assetUrl } from '../asset-url'
import recipes from '#/shared/data/recipes.json'
import { createPlannerCache, planRequest } from '#/shared/planner/plan-entry'
import { buildGraph, parseRoads } from '#/shared/planner/road-graph'
import type { RoadGraph } from '#/shared/planner/road-graph'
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

async function loadGraph(url: string): Promise<RoadGraph | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const type = res.headers.get('content-type') ?? ''
    // A missing file can come back as the app's HTML shell; that is not a graph.
    if (type.includes('text/html')) return null
    return buildGraph(parseRoads(await res.arrayBuffer()))
  } catch {
    return null
  }
}

async function loadCache(): Promise<PlannerCache> {
  const [roads, sea] = await Promise.all([
    loadGraph(assetUrl('map/roads.bin')),
    loadGraph(assetUrl('map/sea.bin')),
  ])
  return createPlannerCache(roads, sea)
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
