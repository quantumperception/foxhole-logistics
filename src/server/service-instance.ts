// Process-wide singleton. Kept on globalThis so dev-server module reloads do not create a
// second cache (and a second stream of upstream requests).

import { config } from './config'
import { createSnapshotService } from './snapshot-service'
import { createWarApiClient } from './warapi-client'
import type { SnapshotService } from './snapshot-service'

const KEY = '__foxholeSnapshotService'

type Holder = { [KEY]?: SnapshotService }

export function snapshotService(): SnapshotService {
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

/** Shared response logic for polled JSON endpoints: ETag match answers 304. */
export function jsonWithEtag(
  request: Request,
  served: { json: string; etag: string },
  cacheControl: string,
): Response {
  const headers = {
    ETag: served.etag,
    'Cache-Control': cacheControl,
    'Content-Type': 'application/json; charset=utf-8',
  }
  if (request.headers.get('if-none-match') === served.etag) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(served.json, { status: 200, headers })
}

export function unavailable(): Response {
  return new Response(JSON.stringify({ status: 'unavailable' }), {
    status: 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Retry-After': '30',
      'Cache-Control': 'no-store',
    },
  })
}
