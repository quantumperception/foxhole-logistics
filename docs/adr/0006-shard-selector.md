# 6. Shard selector

Date: 2026-11-30. Status: accepted. Supersedes the "Able is the only shard" bullet of ADR 0004.

## Context

On 2026-11-30 the Able War API (Live-1) answered every request with a load-balancer 503
while Live-2 and the Dev Branch were up, and the map stayed empty. Regiments also play on
other shards and test on the Dev Branch, so a hard-coded shard is too narrow.

## Decision

- `src/shared/live/shards.ts` lists the shards: Able, Baker, Charlie (`war-service-live`,
  `-2`, `-3`) and the Dev Branch (`war-service-dev`), as documented in the clapfoot/warapi
  README. All answer simple CORS GETs. A new shard is one entry in that list.
- The user picks the shard in the sidebar. The choice is stored in settings
  (`foxmap:settings:v1`); an unknown stored id falls back to Able.
- Until the user picks one (`shardPicked`), each page load asks every shard for its region
  list and war (`src/shared/live/shard-probe.ts`) and opens on the first that answers with
  both: the last shard used if it is live, then Able, Baker, Charlie, then the Dev Branch.
  If none answers, the last shard stays and the "unavailable" notice shows.
- The browser keeps one snapshot service per shard, and the snapshot and static queries are
  keyed by shard, so a switch never mixes two shards' data and switching back is instant.
- Shard ids (`able`, `baker`, `charlie`, `dev`) are stored with user data and must not be
  renamed. User data is already scoped by shard and war, so each shard shows its own.

## Consequences

- A tab still polls only the selected shard. A visitor who has not picked a shard adds
  two requests per shard on page load, and the map waits for that probe (at most the 5 s
  request timeout) before loading.
- Dev Branch data is not final and may name regions with no bundled art; such regions are
  missing from the map until `scripts/build-assets.ts` is rerun.
- The shard is not in the URL, so a shared link opens on the viewer's own choice.
  Superseded by ADR 0008: links now carry the shard.
