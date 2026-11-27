// Main-thread handle on the planner worker.

import type { PlannerMessage, PlannerReply } from './planner.worker'
import type { PlanRequest, PlanResponse } from '#/shared/planner/plan-entry'

let worker: Worker | null = null
let seq = 0
const pending = new Map<
  number,
  { resolve: (p: PlanResponse) => void; reject: (e: Error) => void }
>()

function ensureWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./planner.worker.ts', import.meta.url), {
    type: 'module',
  })
  worker.onmessage = (event: MessageEvent<PlannerReply>) => {
    const reply = event.data
    const waiter = pending.get(reply.id)
    if (!waiter) return
    pending.delete(reply.id)
    if (reply.ok) waiter.resolve(reply.plan)
    else waiter.reject(new Error(reply.error))
  }
  worker.onerror = (event) => {
    const error = new Error(
      event.message || 'The planner stopped unexpectedly.',
    )
    pending.forEach((w) => w.reject(error))
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

export function requestPlan(request: PlanRequest): Promise<PlanResponse> {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    const message: PlannerMessage = { id, request }
    ensureWorker().postMessage(message)
  })
}
