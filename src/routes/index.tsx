import { Suspense, lazy } from 'react'
import { ClientOnly, createFileRoute } from '@tanstack/react-router'

// The map needs WebGL, so the whole app shell loads on the client only.
const App = lazy(() => import('#/client/App'))

export const Route = createFileRoute('/')({ component: Home })

function Loading() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
      Loading map…
    </div>
  )
}

function Home() {
  // The fallback must render nothing: the prerendered SPA shell contains no route
  // content, so anything else here is a hydration mismatch.
  return (
    <ClientOnly fallback={null}>
      <Suspense fallback={<Loading />}>
        <App />
      </Suspense>
    </ClientOnly>
  )
}
