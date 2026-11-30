// Bridges as the map shows them: named after their locality, with the user's
// destroyed-bridge marks applied the same way the planner applies them.

import { gridRef, regionAt, toRegion, toWorld } from '#/shared/hex-layout'
import { bridgeName, resolveBlocks } from '#/shared/planner/bridges'
import { REGIONS } from '#/shared/regions'
import type { BlockedPointRecord } from '../data/user-data'
import type { Bridge, BridgeIndex, MapLabel } from '#/shared/planner/bridges'
import type { StaticData } from '#/shared/snapshot-types'

export interface MapBridge {
  bridge: Bridge
  name: string
  /** Region and grid reference, e.g. "King's Cage · G7 k3". */
  place: string
  destroyed: boolean
}

/** Every map label (towns and localities) in world coordinates. */
export function worldLabels(
  staticData: StaticData | undefined,
): Array<MapLabel> {
  const out: Array<MapLabel> = []
  for (const region of staticData?.regions ?? []) {
    for (const label of region.labels) {
      const w = toWorld(region, label.x, label.y)
      out.push({ text: label.text, x: w.x, y: w.y })
    }
  }
  return out
}

/** Region name and grid reference of a world point. */
export function placeOf(x: number, y: number): string {
  const region = regionAt(REGIONS, { x, y })
  if (!region) return ''
  const n = toRegion(region, { x, y })
  return `${region.displayName} · ${gridRef(n.x, n.y)}`
}

export function mapBridges(
  index: BridgeIndex,
  labels: ReadonlyArray<MapLabel>,
  marks: ReadonlyArray<BlockedPointRecord>,
): { bridges: Array<MapBridge>; unmatched: Array<BlockedPointRecord> } {
  const destroyedMarks = marks.filter((m) => m.kind === 'destroyed-bridge')
  const resolved = resolveBlocks(
    index,
    destroyedMarks.map((m) => ({
      x: m.wx,
      y: m.wy,
      radius: 0,
      kind: 'destroyed-bridge' as const,
    })),
  )
  const down = new Set(resolved.destroyed.map((b) => b.id))
  const unmatched = destroyedMarks.filter((m) =>
    resolved.unmatched.some((u) => u.x === m.wx && u.y === m.wy),
  )
  return {
    bridges: index.bridges.map((bridge) => ({
      bridge,
      name: bridgeName(bridge, labels),
      place: placeOf(bridge.x, bridge.y),
      destroyed: down.has(bridge.id),
    })),
    unmatched,
  }
}
