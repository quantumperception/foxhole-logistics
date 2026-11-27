import { createFileRoute } from '@tanstack/react-router'
import {
  jsonWithEtag,
  snapshotService,
  unavailable,
} from '#/server/service-instance'

export const Route = createFileRoute('/api/static')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const served = await snapshotService().getStatic()
        if (!served) return unavailable()
        return jsonWithEtag(request, served, 'public, max-age=3600')
      },
    },
  },
})
