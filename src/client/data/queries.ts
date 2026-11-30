import { queryOptions } from '@tanstack/react-query'
import { liveService } from './live-service'
import type { ShardId } from '#/shared/live/shards'
import type { Snapshot, StaticData } from '#/shared/snapshot-types'

export class UpstreamUnavailableError extends Error {
  constructor() {
    super('The War API is unreachable and nothing is cached yet.')
    this.name = 'UpstreamUnavailableError'
  }
}

function orUnavailable<T>(value: T | null): T {
  if (value === null) throw new UpstreamUnavailableError()
  return value
}

export const SNAPSHOT_POLL_MS = 60_000

// Keyed by shard, so switching shards never shows another shard's map.
export const snapshotQuery = (shard: ShardId) =>
  queryOptions({
    queryKey: ['snapshot', shard],
    queryFn: async (): Promise<Snapshot> =>
      orUnavailable(await liveService(shard).getSnapshot()),
    refetchInterval: SNAPSHOT_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: SNAPSHOT_POLL_MS / 2,
    // Keep showing the last map when a poll fails.
    retry: 1,
  })

export const staticQuery = (shard: ShardId) =>
  queryOptions({
    queryKey: ['static', shard],
    queryFn: async (): Promise<StaticData> =>
      orUnavailable(await liveService(shard).getStatic()),
    staleTime: 60 * 60 * 1000,
    retry: 1,
  })
