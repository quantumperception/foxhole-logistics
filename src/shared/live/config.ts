// Live War API settings. The app is a static site, so these are constants. The shard is
// chosen by the user (ADR 0006); `shard` here is only the default.

import { DEFAULT_SHARD } from './shards'

export const config = {
  shard: DEFAULT_SHARD as string,
  /** How long a snapshot is used without contacting the War API again. */
  snapshotTtlMs: 60_000,
  warTtlMs: 60_000,
  /** War reports change slowly and cost one request per region, so they refresh less often. */
  reportTtlMs: 5 * 60_000,
  staticTtlMs: 24 * 60 * 60 * 1000,
  requestTimeoutMs: 5_000,
  concurrency: 6,
  backoffMinMs: 30_000,
  backoffMaxMs: 5 * 60_000,
}

export type LiveConfig = typeof config
