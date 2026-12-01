// Dragging a planned leg onto other roads, the way a map app lets you drag its route:
// grab the line to add a via point, grab a via point to move it.

import type { PlanLeg } from '#/shared/planner/plan-run'
import type { RouteVia } from '#/shared/planner/router'

/** Map layer of the dots marking a leg's via points. */
export const ROUTE_VIAS_LAYER_ID = 'route-vias'
/** Map layer under the route line: wider, so the cursor grabs the line easily. */
export const ROUTE_LAYER_ID = 'route-casing'
/** The route line itself, drawn over the casing; it hides the casing from picking. */
export const ROUTE_LINE_LAYER_ID = 'route'

/** A via point drawn on the map. */
export interface ViaHandle {
  leg: PlanLeg
  index: number
  position: [number, number]
}

/** What is being dragged, and where it is now. */
export interface RouteDrag {
  leg: PlanLeg
  /** Index into the leg's vias of the point being moved, or null for a new one. */
  moving: number | null
  /** Where a new point goes in the leg's vias. */
  insertAt: number
  position: [number, number]
}

/** A leg the user can drag: a drive with known ends that does not ride a ship or train. */
export function draggableLeg(leg: PlanLeg): boolean {
  return (
    leg.from !== undefined &&
    leg.to !== undefined &&
    !leg.approximate &&
    !leg.sea &&
    !leg.rail
  )
}

/** Distance along the path, as segment index plus fraction, of the point nearest `p`. */
function along(path: ReadonlyArray<[number, number]>, p: [number, number]) {
  let best = Infinity
  let at = 0
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]
    const [bx, by] = path[i]
    const dx = bx - ax
    const dy = by - ay
    const len = dx * dx + dy * dy
    const t =
      len === 0
        ? 0
        : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len))
    const d = (ax + t * dx - p[0]) ** 2 + (ay + t * dy - p[1]) ** 2
    if (d < best) {
      best = d
      at = i - 1 + t
    }
  }
  return at
}

/**
 * Where a via point grabbed at `grab` goes among the leg's vias: after every via that
 * comes before it along the path.
 */
export function viaInsertIndex(
  path: ReadonlyArray<[number, number]>,
  vias: ReadonlyArray<[number, number]>,
  grab: [number, number],
): number {
  const here = along(path, grab)
  return vias.filter((v) => along(path, v) < here).length
}

/** The leg's via points once the drag ends at `position`. */
export function droppedVias(drag: RouteDrag): Array<[number, number]> {
  const vias = [...(drag.leg.vias ?? [])]
  if (drag.moving !== null) vias[drag.moving] = drag.position
  else vias.splice(drag.insertAt, 0, drag.position)
  return vias
}

/** The anchors either side of the point being dragged, for the drag preview. */
export function dragNeighbours(
  drag: RouteDrag,
): [[number, number], [number, number]] {
  const { leg } = drag
  const ends = [leg.path[0], ...(leg.vias ?? []), leg.path[leg.path.length - 1]]
  // In `ends`, via k sits at k + 1.
  const before = drag.moving !== null ? drag.moving : drag.insertAt
  const after = drag.moving !== null ? drag.moving + 2 : drag.insertAt + 1
  return [ends[before], ends[after]]
}

/** The run's vias with one leg's replaced; an empty list clears that leg. */
export function replaceVias(
  all: ReadonlyArray<RouteVia>,
  from: string,
  to: string,
  points: Array<[number, number]>,
): Array<RouteVia> {
  const rest = all.filter((v) => v.from !== from || v.to !== to)
  return points.length > 0 ? [...rest, { from, to, points }] : rest
}
