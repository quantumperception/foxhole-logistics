import { queryOptions } from '@tanstack/react-query'
import type { Snapshot, StaticData } from '#/shared/snapshot-types'

export class UpstreamUnavailableError extends Error {
  constructor() {
    super('The War API is unreachable and nothing is cached yet.')
    this.name = 'UpstreamUnavailableError'
  }
}

async function getJson<T>(url: string): Promise<T> {
  // The browser revalidates with If-None-Match on its own and hands back the cached body
  // on a 304, so unchanged polls cost almost nothing.
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (res.status === 503) throw new UpstreamUnavailableError()
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return (await res.json()) as T
}

export const SNAPSHOT_POLL_MS = 30_000

export const snapshotQuery = queryOptions({
  queryKey: ['snapshot'],
  queryFn: () => getJson<Snapshot>('/api/snapshot'),
  refetchInterval: SNAPSHOT_POLL_MS,
  refetchIntervalInBackground: false,
  staleTime: SNAPSHOT_POLL_MS / 2,
  // Keep showing the last map when a poll fails.
  retry: 1,
})

export const staticQuery = queryOptions({
  queryKey: ['static'],
  queryFn: () => getJson<StaticData>('/api/static'),
  staleTime: 60 * 60 * 1000,
  retry: 1,
})
