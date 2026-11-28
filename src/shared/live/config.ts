// Live War API settings. The app is a static site, so these are constants; Able is the only
// shard (ADR 0004).

export const config = {
  shard: 'able',
  warApiBaseUrl: 'https://war-service-live.foxholeservices.com/api',
  /** How long a snapshot is used without contacting the War API again. */
  snapshotTtlMs: 60_000,
  warTtlMs: 60_000,
  staticTtlMs: 24 * 60 * 60 * 1000,
  requestTimeoutMs: 5_000,
  concurrency: 6,
  backoffMinMs: 30_000,
  backoffMaxMs: 5 * 60_000,
}

export type LiveConfig = typeof config
