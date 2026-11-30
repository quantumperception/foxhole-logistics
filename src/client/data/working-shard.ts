// Until the user picks a shard, open on the first one that is serving data: the War API
// of a live shard can answer every request with 503 for hours (ADR 0006).

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { settingsStore } from '../settings'
import { config } from '#/shared/live/config'
import { findWorkingShard } from '#/shared/live/shard-probe'
import type { Settings } from '../settings'

/** False while the shard is still being chosen; load live data only once it is true. */
export function useWorkingShard(settings: Settings): boolean {
  const auto = !settings.shardPicked
  const probe = useQuery({
    queryKey: ['working-shard'],
    queryFn: () =>
      findWorkingShard({
        current: settingsStore.get().shard,
        timeoutMs: config.requestTimeoutMs,
      }),
    enabled: auto,
    // Once per page load: shards come and go between visits, not within one.
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  })
  const found = probe.data
  useEffect(() => {
    if (auto && found && found !== settingsStore.get().shard) {
      settingsStore.patch({ shard: found })
    }
  }, [auto, found])
  return !auto || found === settings.shard
}
