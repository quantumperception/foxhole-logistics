// The browser's single snapshot service. Kept on globalThis so dev-server module reloads do
// not create a second cache (and a second stream of War API requests).

import { config } from '#/shared/live/config'
import { createSnapshotService } from '#/shared/live/snapshot-service'
import { createWarApiClient } from '#/shared/live/warapi-client'
import type { SnapshotService } from '#/shared/live/snapshot-service'

const KEY = '__foxholeSnapshotService'

type Holder = { [KEY]?: SnapshotService }

export function liveService(): SnapshotService {
  const holder = globalThis as Holder
  holder[KEY] ??= createSnapshotService({
    config,
    client: createWarApiClient({
      baseUrl: config.warApiBaseUrl,
      timeoutMs: config.requestTimeoutMs,
    }),
  })
  return holder[KEY]
}
