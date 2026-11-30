// The user's rail links on the map: their state (drawn, straight estimate or broken), the
// layers that draw them, and the track being drawn.

import { PathLayer, ScatterplotLayer } from '@deck.gl/layers'
import type { Layer } from '@deck.gl/core'
import { METRES_PER_UNIT } from '#/shared/hex-layout'
import {
  closestOnSegment,
  isStationEnd,
  isStraightLink,
  railLinkStatus,
} from '#/shared/rail'
import { DETOUR_FACTOR } from '#/shared/planner/router'
import type { PinnedSite } from '#/shared/pinned-site'
import type { RailEnd, RailLink, RailLinkStatus } from '#/shared/rail'

export const RAIL_LAYER_ID = 'rail-links'

export interface MapRailLink {
  link: RailLink
  /** World polyline, ends included. Broken links with a missing station end at it. */
  path: Array<[number, number]>
  state: 'drawn' | 'straight' | 'broken'
  status: RailLinkStatus
  fromLabel: string
  toLabel: string
  /** Track length in metres; straight links include the detour estimate. */
  metres: number
}

/** A link being made: picking its second station, or drawing its track. */
export type RailDraft =
  | { kind: 'pick'; fromSiteId: string }
  | {
      kind: 'draw'
      /** The link whose track is being drawn, or null for new track. */
      linkId: string | null
      from: RailEnd
      /** Fixed end of an existing link; null for new track (the last click ends it). */
      to: RailEnd | null
      points: Array<[number, number]>
    }

const endLabel = (end: RailEnd, sites: ReadonlyMap<string, PinnedSite>) =>
  isStationEnd(end)
    ? (sites.get(end.station)?.name ?? 'Missing station')
    : 'junction'

export function mapRailLinks(
  links: ReadonlyArray<RailLink>,
  stations: ReadonlyArray<PinnedSite>,
  allPinned: ReadonlyArray<PinnedSite>,
): Array<MapRailLink> {
  const status = railLinkStatus(links, stations)
  // A station that lost its pin or capability still marks where the link went.
  const anySite = new Map(allPinned.map((s) => [s.id, s]))
  return links.map((link) => {
    const at = (end: RailEnd): [number, number] | null => {
      if (!isStationEnd(end)) return end.junction
      const s = anySite.get(end.station)
      return s ? [s.wx, s.wy] : null
    }
    const a = at(link.from)
    const b = at(link.to)
    const path = [a, ...link.points, b].filter(
      (p): p is [number, number] => p !== null,
    )
    let units = 0
    for (let k = 1; k < path.length; k++) {
      units += Math.hypot(
        path[k][0] - path[k - 1][0],
        path[k][1] - path[k - 1][1],
      )
    }
    const st = status.get(link.id) ?? { ok: false, reason: 'station-missing' }
    const straight = isStraightLink(link)
    return {
      link,
      path,
      status: st,
      state: !st.ok ? 'broken' : straight ? 'straight' : 'drawn',
      fromLabel: endLabel(link.from, anySite),
      toLabel: endLabel(link.to, anySite),
      metres: units * METRES_PER_UNIT * (straight ? DETOUR_FACTOR : 1),
    }
  })
}

/** The link whose track passes within `maxUnits` of a point, or null. */
export function nearestRailLink(
  links: ReadonlyArray<MapRailLink>,
  x: number,
  y: number,
  maxUnits: number,
): MapRailLink | null {
  let best: MapRailLink | null = null
  let bestD = maxUnits
  for (const l of links) {
    for (let k = 0; k + 1 < l.path.length; k++) {
      const { dist } = closestOnSegment([x, y], l.path[k], l.path[k + 1])
      if (dist <= bestD) {
        bestD = dist
        best = l
      }
    }
  }
  return best
}

/** The closest point on drawn, usable track within `maxUnits`, or null. */
export function pointOnDrawnTrack(
  links: ReadonlyArray<MapRailLink>,
  x: number,
  y: number,
  maxUnits: number,
  exceptLinkId: string | null = null,
): [number, number] | null {
  let best: [number, number] | null = null
  let bestD = maxUnits
  for (const l of links) {
    if (l.state !== 'drawn' || l.link.id === exceptLinkId) continue
    for (let k = 0; k + 1 < l.path.length; k++) {
      const hit = closestOnSegment([x, y], l.path[k], l.path[k + 1])
      if (hit.dist <= bestD) {
        bestD = hit.dist
        best = hit.point
      }
    }
  }
  return best
}

const RAIL_RGBA = {
  drawn: [40, 30, 24, 245],
  straight: [251, 146, 60, 150],
  broken: [235, 60, 50, 230],
} as const

export function railLayers(args: {
  links: ReadonlyArray<MapRailLink>
  /** Draft track, already resolved to world points (ends included). */
  draftPath: Array<[number, number]> | null
  visible: boolean
}): Array<Layer> {
  const layers: Array<Layer> = [
    // A light casing under drawn track, so dark rails read on dark art.
    new PathLayer<MapRailLink>({
      id: 'rail-links-casing',
      data: args.links.filter((l) => l.state === 'drawn'),
      visible: args.visible,
      getPath: (l) => l.path,
      getColor: [235, 225, 200, 200],
      getWidth: 7,
      widthUnits: 'pixels',
      jointRounded: true,
    }),
    new PathLayer<MapRailLink>({
      id: RAIL_LAYER_ID,
      data: args.links as Array<MapRailLink>,
      visible: args.visible,
      getPath: (l) => l.path,
      getColor: (l) => [...RAIL_RGBA[l.state]],
      getWidth: (l) => (l.state === 'straight' ? 3 : 4),
      widthUnits: 'pixels',
      jointRounded: true,
      pickable: true,
    }),
  ]
  if (args.draftPath && args.draftPath.length > 0) {
    layers.push(
      new PathLayer<{ path: Array<[number, number]> }>({
        id: 'rail-draft',
        data: [{ path: args.draftPath }],
        getPath: (d) => d.path,
        getColor: [250, 204, 21, 255],
        getWidth: 4,
        widthUnits: 'pixels',
        jointRounded: true,
      }),
      new ScatterplotLayer<[number, number]>({
        id: 'rail-draft-points',
        data: args.draftPath,
        getPosition: (p) => p,
        getRadius: 5,
        radiusUnits: 'pixels',
        getFillColor: [250, 204, 21, 255],
      }),
    )
  }
  return layers
}
