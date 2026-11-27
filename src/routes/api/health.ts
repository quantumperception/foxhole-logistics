import { createFileRoute } from '@tanstack/react-router'
import { snapshotService } from '#/server/service-instance'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: () =>
        new Response(JSON.stringify(snapshotService().health()), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }),
    },
  },
})
