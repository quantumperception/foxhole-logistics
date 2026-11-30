// Sharing a rail network as text: rail stations (their pinned sites), rail links and
// destroyed bridges of one war, as readable JSON with a format header. Importing merges
// it into what the user already has, after a preview. See ADR 0006.

import { METRES_PER_UNIT } from './hex-layout'
import { BRIDGE_MATCH_UNITS } from './planner/bridges'
import { RAIL_STATION_CAPABILITY } from './planner/site-kinds'
import { isStationEnd, isStraightLink } from './rail'
import type { PinnedSite } from './pinned-site'
import type { RailEnd, RailLink } from './rail'

export const RAIL_EXCHANGE_FORMAT = 'foxhole-logistics/rail-network'
export const RAIL_EXCHANGE_VERSION = 1

/** An imported station this close (world units, ~40 m) to one of mine is the same place. */
export const STATION_MERGE_UNITS = 40 / METRES_PER_UNIT

export interface RailNetworkExport {
  format: typeof RAIL_EXCHANGE_FORMAT
  version: typeof RAIL_EXCHANGE_VERSION
  shard: string
  warId: string
  exportedAt: number
  /** The pinned sites that are rail stations, with all their capabilities. */
  stations: Array<PinnedSite>
  links: Array<RailLink>
  /** Destroyed-bridge marks, as world points. */
  destroyedBridges: Array<{ x: number; y: number }>
}

export function exportRailNetwork(args: {
  shard: string
  warId: string
  sites: ReadonlyArray<PinnedSite>
  links: ReadonlyArray<RailLink>
  destroyedBridges: ReadonlyArray<{ x: number; y: number }>
  now: number
}): string {
  const doc: RailNetworkExport = {
    format: RAIL_EXCHANGE_FORMAT,
    version: RAIL_EXCHANGE_VERSION,
    shard: args.shard,
    warId: args.warId,
    exportedAt: args.now,
    stations: args.sites.filter((s) =>
      s.capabilities.includes(RAIL_STATION_CAPABILITY),
    ),
    links: [...args.links],
    destroyedBridges: [...args.destroyedBridges],
  }
  return JSON.stringify(doc, null, 1)
}

/** True when the text claims to be a rail network export (it may still be invalid). */
export function looksLikeRailNetwork(text: string): boolean {
  return text.includes(RAIL_EXCHANGE_FORMAT)
}

const isPoint = (p: unknown): p is [number, number] =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((n) => typeof n === 'number' && Number.isFinite(n))

const isEnd = (e: unknown): e is RailEnd => {
  if (typeof e !== 'object' || e === null) return false
  const end = e as Record<string, unknown>
  return typeof end.station === 'string' || isPoint(end.junction)
}

/** Reads a pasted export for this war. Throws an Error that explains what is wrong. */
export function parseRailNetwork(
  text: string,
  expect: { shard: string; warId: string },
): RailNetworkExport {
  let doc: Partial<RailNetworkExport>
  try {
    doc = JSON.parse(text) as Partial<RailNetworkExport>
  } catch {
    throw new Error('This is not a rail network export.')
  }
  if (doc.format !== RAIL_EXCHANGE_FORMAT) {
    throw new Error('This is not a rail network export.')
  }
  if (doc.version !== RAIL_EXCHANGE_VERSION) {
    throw new Error(
      `This rail network was exported by a newer or older version (${String(doc.version)}) and cannot be read.`,
    )
  }
  if (doc.shard !== expect.shard || doc.warId !== expect.warId) {
    throw new Error(
      'This rail network is from another war or shard. Track does not survive a war, so it was not imported.',
    )
  }
  const stations = Array.isArray(doc.stations) ? doc.stations : []
  const links = Array.isArray(doc.links) ? doc.links : []
  const bridges = Array.isArray(doc.destroyedBridges)
    ? doc.destroyedBridges
    : []
  return {
    format: RAIL_EXCHANGE_FORMAT,
    version: RAIL_EXCHANGE_VERSION,
    shard: doc.shard,
    warId: doc.warId,
    exportedAt: typeof doc.exportedAt === 'number' ? doc.exportedAt : 0,
    stations: stations.filter(
      (s) =>
        typeof s.id === 'string' &&
        typeof s.wx === 'number' &&
        typeof s.wy === 'number' &&
        Array.isArray(s.capabilities),
    ),
    links: links.filter(
      (l) =>
        typeof l.id === 'string' &&
        isEnd(l.from) &&
        isEnd(l.to) &&
        Array.isArray(l.points) &&
        l.points.every(isPoint),
    ),
    destroyedBridges: bridges.filter(
      (b) => typeof b.x === 'number' && typeof b.y === 'number',
    ),
  }
}

/** What importing would do, shown before anything is written. */
export interface RailMergePlan {
  /** New pinned sites to create. */
  addStations: Array<PinnedSite>
  /** My sites that match an imported station: written with the Rail station capability. */
  mergeStations: Array<PinnedSite>
  addLinks: Array<RailLink>
  /** My straight links that get the imported drawn track. */
  replaceLinks: Array<RailLink>
  skippedLinks: number
  addDestroyedBridges: Array<{ x: number; y: number }>
}

/**
 * Merges an import into my data. A station within ~40 m of one of my pinned sites is that
 * site (which gains the Rail station capability). For a link joining the same ends as one
 * of mine, drawn track beats a straight link, and mine is kept when both are drawn.
 * Destroyed bridges are the union of both.
 */
export function mergeRailNetwork(
  mine: {
    sites: ReadonlyArray<PinnedSite>
    links: ReadonlyArray<RailLink>
    destroyedBridges: ReadonlyArray<{ x: number; y: number }>
  },
  theirs: RailNetworkExport,
  newId: (prefix: string) => string,
): RailMergePlan {
  const addStations: Array<PinnedSite> = []
  const mergeStations: Array<PinnedSite> = []
  const stationId = new Map<string, string>()
  const takenIds = new Set(mine.sites.map((s) => s.id))
  for (const s of theirs.stations) {
    const same = mine.sites.find(
      (m) => Math.hypot(m.wx - s.wx, m.wy - s.wy) <= STATION_MERGE_UNITS,
    )
    if (same) {
      stationId.set(s.id, same.id)
      if (!same.capabilities.includes(RAIL_STATION_CAPABILITY)) {
        mergeStations.push({
          ...same,
          capabilities: [...same.capabilities, RAIL_STATION_CAPABILITY],
        })
      }
      continue
    }
    const id = takenIds.has(s.id) ? newId('pin') : s.id
    takenIds.add(id)
    stationId.set(s.id, id)
    addStations.push({
      ...s,
      id,
      shard: theirs.shard,
      warId: theirs.warId,
      capabilities: s.capabilities.includes(RAIL_STATION_CAPABILITY)
        ? s.capabilities
        : [...s.capabilities, RAIL_STATION_CAPABILITY],
    })
  }

  const remap = (end: RailEnd): RailEnd =>
    isStationEnd(end)
      ? { station: stationId.get(end.station) ?? end.station }
      : { junction: end.junction }
  const endKey = (end: RailEnd) =>
    isStationEnd(end)
      ? `s:${end.station}`
      : `j:${Math.round(end.junction[0])},${Math.round(end.junction[1])}`
  const linkKey = (from: RailEnd, to: RailEnd) =>
    [endKey(from), endKey(to)].sort().join('|')
  const mineByKey = new Map(mine.links.map((l) => [linkKey(l.from, l.to), l]))
  const takenLinks = new Set(mine.links.map((l) => l.id))

  const addLinks: Array<RailLink> = []
  const replaceLinks: Array<RailLink> = []
  let skippedLinks = 0
  for (const l of theirs.links) {
    const from = remap(l.from)
    const to = remap(l.to)
    const existing = mineByKey.get(linkKey(from, to))
    const incoming: RailLink = {
      ...l,
      from,
      to,
      shard: theirs.shard,
      warId: theirs.warId,
    }
    if (existing) {
      if (isStraightLink(existing) && !isStraightLink(incoming)) {
        // Keep my link's ends and direction; the drawn points run from its `from`.
        const sameWay = endKey(existing.from) === endKey(from)
        replaceLinks.push({
          ...existing,
          points: sameWay ? incoming.points : [...incoming.points].reverse(),
        })
      } else {
        skippedLinks++
      }
      continue
    }
    const id = takenLinks.has(l.id) ? newId('rail') : l.id
    takenLinks.add(id)
    addLinks.push({ ...incoming, id })
    mineByKey.set(linkKey(from, to), incoming)
  }

  const addDestroyedBridges = theirs.destroyedBridges.filter(
    (b) =>
      !mine.destroyedBridges.some(
        (m) => Math.hypot(m.x - b.x, m.y - b.y) <= BRIDGE_MATCH_UNITS,
      ),
  )
  return {
    addStations,
    mergeStations,
    addLinks,
    replaceLinks,
    skippedLinks,
    addDestroyedBridges,
  }
}
