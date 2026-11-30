// One snapshot service per shard in the browser. Kept on globalThis so dev-server module
// reloads do not create a second cache (and a second stream of War API requests).
// Switching back to a shard reuses its cache.

import { config } from '#/shared/live/config'
import { shardById } from '#/shared/live/shards'
import { createSnapshotService } from '#/shared/live/snapshot-service'
import { createWarApiClient } from '#/shared/live/warapi-client'
import type { ShardId } from '#/shared/live/shards'
import type { SnapshotService } from '#/shared/live/snapshot-service'

const KEY = '__foxholeSnapshotServices'

type Holder = { [KEY]?: Map<ShardId, SnapshotService> }

export function liveService(shardId: ShardId): SnapshotService {
  const holder = globalThis as Holder
  const services = (holder[KEY] ??= new Map())
  let service = services.get(shardId)
  if (!service) {
    const shard = shardById(shardId)
    service = createSnapshotService({
      config: { ...config, shard: shard.id },
      client: createWarApiClient({
        baseUrl: shard.baseUrl,
        timeoutMs: config.requestTimeoutMs,
      }),
    })
    services.set(shardId, service)
  }
  return service
}
