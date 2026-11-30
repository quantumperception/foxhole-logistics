# 5. Usage analytics with Umami Cloud

Date: 2026-11-30. Status: accepted.

## Context

We want to know how many people use the site, how long a visit lasts and which features
they use. The site is static (ADR 0004), so analytics must be a hosted service loaded by a
script tag, free, and must not undo the promise that user data stays in the browser.

## Decision

- Umami Cloud's free plan: no cookies, no cross-site identifiers, so no consent banner.
  It counts page views, visits and visit duration, and follows client-side route changes
  on its own.
- The tracker loads only when the build sets `VITE_UMAMI_WEBSITE_ID`. The Pages workflow
  takes it from the repository variable `UMAMI_WEBSITE_ID`; local dev and forks send
  nothing. Browsers that send Do Not Track are not counted.
- Custom events go through `track()` in `src/client/analytics.ts` and carry feature names
  and coarse options only: `plan-run` (goal kind), `stockpile-imported` (whether a new
  site was pinned with it) and `site-pinned`. Never item names, stockpile contents, site
  names or anything the user typed.

## Consequences

- Visitors with ad blockers are not counted; the numbers are a floor.
- Raising the plan or self-hosting Umami needs no code change beyond the script URL.
