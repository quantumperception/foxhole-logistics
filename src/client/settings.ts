import { useSyncExternalStore } from 'react'
import { createLocalStore } from './store/local-store'
import { DEFAULT_SHARD, isShardId } from '#/shared/live/shards'
import type { ShardId } from '#/shared/live/shards'
import type { TeamId } from '#/shared/warapi-types'

export type Faction = Exclude<TeamId, 'NONE'>
export type GatherMethod = 'hammer' | 'sledgehammer' | 'harvester'

export interface Settings {
  /** War API shard the map shows. User data is kept per shard and war. */
  shard: ShardId
  /** The user chose the shard. Until then the app opens on the first shard with data. */
  shardPicked: boolean
  /** Faction is chosen per war: players can switch sides between wars. */
  factionByWar: Record<string, Faction>
  gatherMethod: GatherMethod
  /** Stockpiles newer than this are used freely by the planner. */
  stockpileFreshHours: number
  /** Stockpiles older than this are ignored by the planner. */
  stockpileMaxHours: number
  allowMpf: boolean
  allowMines: boolean
  safeRoutesOnly: boolean
  /** New runs sail between ports when that is quicker or the only way. */
  defaultUseSea: boolean
  /** Ship new runs sail; empty for the planner's default ship. */
  defaultShipName: string
  /** New runs ride trains on your rail links when that is quicker or the only way. */
  defaultUseRail: boolean
  /** Flatbed cars the train pulls in new runs. */
  defaultTrainCars: number
  /** Items and vehicles the user marked as not yet unlocked by tech. */
  lockedTech: Array<string>
  /** A complete plan has been made once; the "How it works" guide then starts closed. */
  plannedOnce: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  shard: DEFAULT_SHARD,
  shardPicked: false,
  factionByWar: {},
  gatherMethod: 'sledgehammer',
  stockpileFreshHours: 6,
  stockpileMaxHours: 24,
  allowMpf: false,
  allowMines: false,
  safeRoutesOnly: true,
  defaultUseSea: true,
  defaultShipName: '',
  defaultUseRail: true,
  defaultTrainCars: 4,
  lockedTech: [],
  plannedOnce: false,
}

const store = createLocalStore<Partial<Settings>>('foxmap:settings:v1', {})

let snapshot: Settings = DEFAULT_SETTINGS
let snapshotSource: unknown = null

// Keep the same object identity until the stored value changes, as
// useSyncExternalStore requires.
function current(): Settings {
  const raw = store.get()
  if (raw !== snapshotSource) {
    snapshotSource = raw
    snapshot = { ...DEFAULT_SETTINGS, ...raw }
    // A shard removed from the list, or a hand-edited backup, falls back to the default.
    if (!isShardId(snapshot.shard)) snapshot.shard = DEFAULT_SHARD
  }
  return snapshot
}

export const settingsStore = {
  get: current,
  patch: (p: Partial<Settings>) => store.set({ ...current(), ...p }),
  setFaction: (warId: string, faction: Faction) =>
    store.set({
      ...current(),
      factionByWar: { ...current().factionByWar, [warId]: faction },
    }),
  subscribe: store.subscribe,
}

export function useSettings(): Settings {
  return useSyncExternalStore(store.subscribe, current, () => DEFAULT_SETTINGS)
}

export function factionFor(
  settings: Settings,
  warId: string | undefined,
): Faction | null {
  if (!warId) return null
  return settings.factionByWar[warId] ?? null
}
