# 8. Page state in query params

Date: 2026-11-30. Status: accepted. Amends the last consequence of ADR 0006 (the shard is
now in the URL).

## Context

All page state lived in React state, so a reload or a shared link lost the open tab, the
selected site and the open run. The app is one prerendered `index.html` on GitHub Pages
(ADR 0004): a deep path such as `/plan` would 404 on reload.

## Decision

- Page state lives in query params on the single `/` route, validated and stripped of
  defaults by the route:
  - `tab`: `plan` or `data` (the map tab is the default);
  - `sel`: the selected structure key or pinned site id;
  - `run`: the id of an open **saved** run;
  - `shard`: the shard id; a link's shard becomes the visitor's remembered shard;
  - `hide`: hidden teams and structure categories, comma-separated.
- Only tab changes add a history entry; selection, filters, run and shard replace it, so
  clicking around the map does not fill the history.
- A `sel` that does not resolve (another browser's pinned site, another war) is dropped
  with a short notice.
- The map position is deliberately not in the URL: it changes every frame and is not
  worth sharing.
- State that is too big or too private for a link stays in `sessionStorage`: the planner
  draft and the latest unsaved run. A `run` link wins over a held unsaved run.
- Components read each param through its own selector, so a change re-renders only what
  uses it.

## Consequences

- Shared links depend on these param names and values; renaming one breaks old links.
- Pinned sites and saved runs exist only in the sender's browser, so links to them open
  for the sender alone.
