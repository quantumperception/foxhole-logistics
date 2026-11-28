# 2. Architecture

Date: 2026-11-27. Status: accepted.

## Decision

- _Superseded by ADR 0004:_ TanStack Start (Vite, React 19) deployed as a long-lived Node
  server, so a module-level cache is valid.
- _Superseded by ADR 0004:_ The server proxies the War API: per-path ETag cache, lazy
  stale-while-revalidate, single-flight refresh, last good data kept on upstream failure.
  The browser polls one aggregated snapshot endpoint that answers 304 when nothing
  changed. Server routes are used instead of server functions because polling needs real
  ETag semantics.
- The map is deck.gl with an orthographic (flat) view: one bitmap per region, one icon
  layer with GPU picking, path layers for routes. It renders on the client only.
- `src/shared` is pure and isomorphic and holds all domain logic; it imports nothing from
  `src/server` or `src/client`. The server never imports deck.gl.
- The run planner runs client-side in a Web Worker, because its inputs (stockpiles, pinned
  sites, settings) live in the browser.
- User data (stockpiles, pinned sites, runs, settings) is stored in the browser only,
  behind async repository interfaces so shared storage can replace it later. No auth.
- Able is the only shard; the shard is a config value. Faction is a setting stored per war.

## Consequences

Data does not follow the user across browsers; JSON backup export/import covers that.
