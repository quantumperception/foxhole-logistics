// Finds a shard whose War API is serving data, so the app does not open on a shard that
// is down (ADR 0006). Live shards come before the Dev Branch.

import { SHARDS, shardById } from './shards'
import { createWarApiClient } from './warapi-client'
import type { ShardId } from './shards'
import type { FetchLike, WarApiClient } from './warapi-client'

/** True when the shard lists its regions and names its current war. */
export async function shardHasData(client: WarApiClient): Promise<boolean> {
  const [maps, war] = await Promise.all([
    client.get<unknown>('/worldconquest/maps'),
    client.get<unknown>('/worldconquest/war'),
  ])
  if (maps.status !== 'ok' || war.status !== 'ok') return false
  const warId = (war.body as { warId?: unknown } | null)?.warId
  return (
    Array.isArray(maps.body) &&
    maps.body.length > 0 &&
    typeof warId === 'string'
  )
}

/**
 * Shards in the order to try: `current` first when it is live, so a working shard is
 * kept, then the other live shards in list order, then the Dev Branch.
 */
export function shardPreference(current: ShardId): Array<ShardId> {
  const live: Array<ShardId> = SHARDS.filter((s) => s.live).map((s) => s.id)
  const test = SHARDS.filter((s) => !s.live).map((s) => s.id)
  const first = live.includes(current) ? [current] : []
  return [...first, ...live.filter((id) => id !== current), ...test]
}

/** The first shard in preference order that has data, or `current` when none does. */
export async function findWorkingShard(opts: {
  current: ShardId
  timeoutMs: number
  fetchImpl?: FetchLike
}): Promise<ShardId> {
  const order = shardPreference(opts.current)
  // Probe all shards at once, so a shard that times out does not delay the next one,
  // but answer as soon as every shard ahead of a working one has failed.
  const probes = order.map((id) =>
    shardHasData(
      createWarApiClient({
        baseUrl: shardById(id).baseUrl,
        timeoutMs: opts.timeoutMs,
        fetchImpl: opts.fetchImpl,
      }),
    ),
  )
  for (const [i, probe] of probes.entries()) {
    if (await probe) return order[i]
  }
  return opts.current
}
