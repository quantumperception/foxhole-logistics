# 4. Static hosting on GitHub Pages

Date: 2026-11-28. Status: accepted. Supersedes the server bullets of ADR 0002.

## Context

The app is shared with one regiment by link. GitHub Pages is free for a public repo but
serves static files only, so the Node server that proxied the War API cannot run there.

## Decision

- The app is a static SPA: TanStack Start in SPA mode prerenders one shell, and routes
  render on the client only. The site is served under `/<repo>/`; the build reads the base
  path from `BASE_PATH`, and public files are addressed through `assetUrl()`.
- Each browser polls the War API directly, every 60 s, paused in hidden tabs. The snapshot
  service (`src/shared/live`) keeps single-flight refreshes, keep-last-good regions and
  exponential backoff. A stale snapshot is refreshed before it is returned.
- Requests stay simple CORS GETs. The War API answers preflights without
  `Access-Control-Allow-Headers`, so we send no `If-None-Match` or other headers and let the
  browser's HTTP cache revalidate with ETags.
- Able is the only shard, hard-coded. (Superseded by ADR 0006: the user picks the shard.)
- A GitHub Actions workflow deploys every push to `main` after formatting, lint, type and
  test checks, and adds a `404.html` copy of the shell for deep links.
- User data stays in `localStorage`. On `*.github.io` the origin is shared with the
  owner's other project pages; keys are namespaced (`foxmap:`) and the data is not
  sensitive. Data moves between origins with the JSON backup.

## Consequences

- There is no shared cache: War API load grows with the number of open tabs (about 55
  requests per tab per minute). Acceptable for one regiment; revisit if the audience grows.
- The proxy, its ETag handling and `/api/health` are gone; git history and ADR 0002 keep
  them if a server is ever needed again.

## Amendment (2026-11-30): war reports

- Each tab also reads every region's war report (`/worldconquest/warReport/:mapName`:
  enlistments, casualties per side, day of war), for the casualty totals in the war
  status and the region lines in the hover card.
- Reports refresh every 5 minutes, not every poll, so they add about 11 requests per tab
  per minute on average (about 66 in all). They are skipped while most regions fail, a
  failed report keeps the last good one without marking the region stale, and they are
  dropped when the war changes.
