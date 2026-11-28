import { queryOptions } from '@tanstack/react-query'
import { liveService } from './live-service'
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

export const snapshotQuery = queryOptions({
  queryKey: ['snapshot'],
  queryFn: async (): Promise<Snapshot> =>
    orUnavailable(await liveService().getSnapshot()),
  refetchInterval: SNAPSHOT_POLL_MS,
  refetchIntervalInBackground: false,
  staleTime: SNAPSHOT_POLL_MS / 2,
  // Keep showing the last map when a poll fails.
  retry: 1,
})

export const staticQuery = queryOptions({
  queryKey: ['static'],
  queryFn: async (): Promise<StaticData> =>
    orUnavailable(await liveService().getStatic()),
  staleTime: 60 * 60 * 1000,
  retry: 1,
})
