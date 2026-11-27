// Server configuration. The shard is a config value (Able by default).

const env = (name: string): string | undefined => {
  const v = process.env[name]
  return v && v.trim() !== '' ? v.trim() : undefined
}

export const config = {
  shard: env('SHARD_NAME') ?? 'able',
  warApiBaseUrl:
    env('WARAPI_BASE_URL') ??
    'https://war-service-live.foxholeservices.com/api',
  /** How long a snapshot is served without contacting the War API again. */
  snapshotTtlMs: Number(env('SNAPSHOT_TTL_MS') ?? 30_000),
  warTtlMs: 60_000,
  staticTtlMs: 24 * 60 * 60 * 1000,
  requestTimeoutMs: 5_000,
  concurrency: 6,
  backoffMinMs: 30_000,
  backoffMaxMs: 5 * 60_000,
}

export type ServerConfig = typeof config
