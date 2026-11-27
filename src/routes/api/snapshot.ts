import { createFileRoute } from '@tanstack/react-router'
import {
  jsonWithEtag,
  snapshotService,
  unavailable,
} from '#/server/service-instance'

export const Route = createFileRoute('/api/snapshot')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const served = await snapshotService().getSnapshot()
        if (!served) return unavailable()
        // no-cache: the browser must revalidate, and gets a 304 when nothing changed.
        return jsonWithEtag(request, served, 'no-cache')
      },
    },
  },
})
