// Minimal War API client: conditional GET with a timeout. Never throws; failures are
// reported as a result so callers can keep serving their last good data.

export type FetchResult<T> =
  | { status: 'ok'; body: T; etag: string | null }
  | { status: 'not-modified' }
  | { status: 'error'; reason: string }

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{
  status: number
  headers: { get: (name: string) => string | null }
  json: () => Promise<unknown>
}>

export interface WarApiClient {
  get: <T>(path: string, etag?: string | null) => Promise<FetchResult<T>>
}

export function createWarApiClient(opts: {
  baseUrl: string
  timeoutMs: number
  fetchImpl?: FetchLike
}): WarApiClient {
  const fetchImpl: FetchLike =
    opts.fetchImpl ?? ((url, init) => fetch(url, init))
  return {
    async get<T>(path: string, etag?: string | null): Promise<FetchResult<T>> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), opts.timeoutMs)
      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          // Generic client name: no personal or project details go upstream.
          'User-Agent': 'foxhole-map-client',
        }
        if (etag) headers['If-None-Match'] = etag
        const res = await fetchImpl(`${opts.baseUrl}${path}`, {
          headers,
          signal: controller.signal,
        })
        if (res.status === 304) return { status: 'not-modified' }
        if (res.status !== 200) {
          return { status: 'error', reason: `HTTP ${res.status}` }
        }
        const body = (await res.json()) as T
        return { status: 'ok', body, etag: res.headers.get('etag') }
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
