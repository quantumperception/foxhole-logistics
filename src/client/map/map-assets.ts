// Optional map assets: Improved Map Mod layers and the traced road graph. Either may be
// absent from a build; a missing file comes back as 404 or as the app's HTML shell, and
// both mean "not available", never an error.

import { queryOptions } from '@tanstack/react-query'
import { assetUrl } from '../asset-url'
import { findBridges } from '#/shared/planner/bridges'
import {
  EDGE_SQUARE,
  buildGraph,
  parseRoads,
} from '#/shared/planner/road-graph'
import type { ImmManifest } from '#/shared/imm'
import type { BridgeIndex } from '#/shared/planner/bridges'

async function fetchOptional(path: string): Promise<Response | null> {
  try {
    const res = await fetch(assetUrl(path))
    if (!res.ok) return null
    const type = res.headers.get('content-type') ?? ''
    if (type.includes('text/html')) return null
    return res
  } catch {
    return null
  }
}

export const immManifestQuery = queryOptions({
  queryKey: ['imm-manifest'],
  queryFn: async (): Promise<ImmManifest | null> => {
    const res = await fetchOptional('map/imm/manifest.json')
    if (!res) return null
    try {
      const body = (await res.json()) as Partial<ImmManifest>
      if (body.schema !== 1 || typeof body.layers !== 'object') return null
      return body as ImmManifest
    } catch {
      return null
    }
  },
  staleTime: Infinity,
  retry: false,
})

export function immImageUrl(dir: string, apiName: string): string {
  return assetUrl(`map/imm/${dir}/${apiName}.webp`)
}

/** Road edges ready for a LineLayer: 6 floats (ax, ay, 0, bx, by, 0) per edge. */
export interface RoadSegments {
  length: number
  positions: Float32Array
  /** Road tier per edge: 1 mud, 2 dirt, 3 paved. */
  tiers: Uint8Array
  /** Bridges in the graph, the same ones the planner sees. */
  bridges: BridgeIndex
}

export const tracedRoadsQuery = queryOptions({
  queryKey: ['traced-roads'],
  queryFn: async (): Promise<RoadSegments | null> => {
    const res = await fetchOptional('map/roads.bin')
    if (!res) return null
    try {
      const raw = parseRoads(await res.arrayBuffer())
      // Joins across town squares are drivable but not drawn in the art: skip them.
      const drawn: Array<number> = []
      for (let i = 0; i < raw.edgesA.length; i++) {
        if (!((raw.flags?.[i] ?? 0) & EDGE_SQUARE)) drawn.push(i)
      }
      const n = drawn.length
      const positions = new Float32Array(n * 6)
      const tiers = new Uint8Array(n)
      drawn.forEach((e, i) => {
        const a = raw.edgesA[e]
        const b = raw.edgesB[e]
        positions[i * 6] = raw.xs[a]
        positions[i * 6 + 1] = raw.ys[a]
        positions[i * 6 + 3] = raw.xs[b]
        positions[i * 6 + 4] = raw.ys[b]
        tiers[i] = raw.tiers[e]
      })
      return {
        length: n,
        positions,
        tiers,
        bridges: findBridges(buildGraph(raw)),
      }
    } catch {
      return null
    }
  },
  staleTime: Infinity,
  retry: false,
})
