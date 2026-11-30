// War API shards the user can pick from (ADR 0006). Hosts come from the clapfoot/warapi
// README; every one answers simple CORS GETs with Access-Control-Allow-Origin: *.

export interface Shard {
  /** Stored with user data (stockpiles, pins, runs); never rename an existing id. */
  id: string
  label: string
  /** Short qualifier shown next to the label. */
  detail: string
  baseUrl: string
  /** A live game shard, as opposed to the Dev Branch test server. */
  live: boolean
}

export const SHARDS = [
  {
    id: 'able',
    label: 'Able',
    detail: 'Live-1',
    baseUrl: 'https://war-service-live.foxholeservices.com/api',
    live: true,
  },
  {
    id: 'baker',
    label: 'Baker',
    detail: 'Live-2',
    baseUrl: 'https://war-service-live-2.foxholeservices.com/api',
    live: true,
  },
  {
    id: 'charlie',
    label: 'Charlie',
    detail: 'Live-3',
    baseUrl: 'https://war-service-live-3.foxholeservices.com/api',
    live: true,
  },
  {
    id: 'dev',
    label: 'Dev Branch',
    detail: 'test server',
    baseUrl: 'https://war-service-dev.foxholeservices.com/api',
    live: false,
  },
] as const satisfies ReadonlyArray<Shard>

export type ShardId = (typeof SHARDS)[number]['id']

export const DEFAULT_SHARD: ShardId = 'able'

export function isShardId(value: unknown): value is ShardId {
  return SHARDS.some((s) => s.id === value)
}

/** The shard with this id, or the default shard for unknown ids. */
export function shardById(id: string): Shard {
  return (
    SHARDS.find((s) => s.id === id) ??
    SHARDS.find((s) => s.id === DEFAULT_SHARD)!
  )
}
