// The user's rail network. No API or map art shows track (it is player-built), so users
// enter it: a rail link joins two rail stations (pinned sites with the Rail station
// capability) either as a straight link, timed as an estimate, or as drawn track. Drawn
// track may end on other drawn track, which makes a junction. See ADR 0006.

import { RAIL_STATION_CAPABILITY } from './planner/site-kinds'

/** One end of a rail link: a station (pinned site id) or a junction on other drawn track. */
export type RailEnd = { station: string } | { junction: [number, number] }

export interface RailLink {
  id: string
  shard: string
  warId: string
  from: RailEnd
  to: RailEnd
  /** Interior track points in world units. Empty with two station ends: a straight link. */
  points: Array<[number, number]>
  createdAt: number
}

/** A rail station as the network needs it. */
export interface RailStation {
  id: string
  wx: number
  wy: number
}

/** How far (world units) a junction may be from track and still sit on it. ~20 m. */
export const JUNCTION_SNAP_UNITS = 9.5

export type RailLinkStatus =
  { ok: true } | { ok: false; reason: 'station-missing' | 'junction-off-track' }

export const isStationEnd = (e: RailEnd): e is { station: string } =>
  'station' in e

/**
 * A straight link: no drawn points and stations at both ends. A link with a junction end
 * is always drawn track, even with no points between its ends.
 */
export function isStraightLink(link: RailLink): boolean {
  return (
    link.points.length === 0 && isStationEnd(link.from) && isStationEnd(link.to)
  )
}

/** Stations among the pinned sites: those with the Rail station capability. */
export function railStations<
  T extends { id: string; wx: number; wy: number; capabilities: Array<string> },
>(sites: ReadonlyArray<T>): Array<T> {
  return sites.filter((s) => s.capabilities.includes(RAIL_STATION_CAPABILITY))
}

/** The world point of a link end, or null when its station is gone. */
export function endPoint(
  end: RailEnd,
  stations: ReadonlyMap<string, RailStation>,
): [number, number] | null {
  if (!isStationEnd(end)) return end.junction
  const s = stations.get(end.station)
  return s ? [s.wx, s.wy] : null
}

/** The whole polyline of a link, ends included; null when a station end is gone. */
export function linkPolyline(
  link: RailLink,
  stations: ReadonlyMap<string, RailStation>,
): Array<[number, number]> | null {
  const a = endPoint(link.from, stations)
  const b = endPoint(link.to, stations)
  if (!a || !b) return null
  return [a, ...link.points, b]
}

/** Closest point on segment ab to p, with its position t along it (0..1). */
export function closestOnSegment(
  p: [number, number],
  a: [number, number],
  b: [number, number],
): { point: [number, number]; t: number; dist: number } {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t =
    len2 === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2),
        )
  const point: [number, number] = [a[0] + dx * t, a[1] + dy * t]
  return { point, t, dist: Math.hypot(point[0] - p[0], point[1] - p[1]) }
}

/** Where a junction sits on other drawn track: the link, segment and point, or null. */
export function junctionOnTrack(
  at: [number, number],
  self: string,
  drawn: ReadonlyMap<string, Array<[number, number]>>,
): {
  linkId: string
  segment: number
  t: number
  point: [number, number]
} | null {
  let best: {
    linkId: string
    segment: number
    t: number
    point: [number, number]
  } | null = null
  let bestD = JUNCTION_SNAP_UNITS
  for (const [linkId, line] of drawn) {
    if (linkId === self) continue
    for (let k = 0; k + 1 < line.length; k++) {
      const hit = closestOnSegment(at, line[k], line[k + 1])
      if (hit.dist <= bestD) {
        bestD = hit.dist
        best = { linkId, segment: k, t: hit.t, point: hit.point }
      }
    }
  }
  return best
}

/**
 * Which links can be used. A link is broken when a station end has no pinned site with
 * the Rail station capability, or a junction end no longer lies on usable drawn track.
 * Broken links are kept, never deleted.
 */
export function railLinkStatus(
  links: ReadonlyArray<RailLink>,
  stations: ReadonlyArray<RailStation>,
): Map<string, RailLinkStatus> {
  const byId = new Map(stations.map((s) => [s.id, s]))
  const status = new Map<string, RailLinkStatus>()
  for (const link of links) {
    const missing = [link.from, link.to].some(
      (e) => isStationEnd(e) && !byId.has(e.station),
    )
    status.set(
      link.id,
      missing ? { ok: false, reason: 'station-missing' } : { ok: true },
    )
  }
  // Junctions only count on track that is itself usable, so settle them in rounds.
  for (let changed = true; changed;) {
    changed = false
    const drawn = new Map<string, Array<[number, number]>>()
    for (const link of links) {
      if (isStraightLink(link)) continue
      if (!status.get(link.id)?.ok) continue
      const line = linkPolyline(link, byId)
      if (line) drawn.set(link.id, line)
    }
    for (const link of links) {
      if (!status.get(link.id)?.ok) continue
      for (const end of [link.from, link.to]) {
        if (isStationEnd(end)) continue
        if (!junctionOnTrack(end.junction, link.id, drawn)) {
          status.set(link.id, { ok: false, reason: 'junction-off-track' })
          changed = true
          break
        }
      }
    }
  }
  return status
}
