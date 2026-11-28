// Minimal War API client: GET with a timeout. Never throws; failures are reported as a
// result so callers can keep using their last good data.
//
// Requests must stay "simple" CORS requests: the War API answers preflights without
// Access-Control-Allow-Headers, so adding headers such as If-None-Match would make the
// browser block the call. The browser's HTTP cache revalidates with ETags on its own.

export type FetchResult<T> =
  { status: 'ok'; body: T } | { status: 'error'; reason: string }

export type FetchLike = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<{ status: number; json: () => Promise<unknown> }>

export interface WarApiClient {
  get: <T>(path: string) => Promise<FetchResult<T>>
}

export function createWarApiClient(opts: {
  baseUrl: string
  timeoutMs: number
  fetchImpl?: FetchLike
}): WarApiClient {
  const fetchImpl: FetchLike =
    opts.fetchImpl ?? ((url, init) => fetch(url, init))
  return {
    async get<T>(path: string): Promise<FetchResult<T>> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), opts.timeoutMs)
      try {
        const res = await fetchImpl(`${opts.baseUrl}${path}`, {
          signal: controller.signal,
        })
        if (res.status !== 200) {
          return { status: 'error', reason: `HTTP ${res.status}` }
        }
        return { status: 'ok', body: (await res.json()) as T }
      } catch (err) {
        const reason =
          err instanceof Error && err.name === 'AbortError'
            ? 'timeout'
            : err instanceof Error
              ? err.message
              : 'unknown error'
        return { status: 'error', reason }
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
