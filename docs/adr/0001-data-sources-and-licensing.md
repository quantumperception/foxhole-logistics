# 1. Data sources and licensing

Date: 2026-11-27. Status: accepted.

## Context

The public War API returns six fields per structure (`teamId`, `iconType`, `x`, `y`, `flags`,
`viewDirection`). It has no stockpile contents, no player-built structures, no roads and no
recipes. Everything else must come from other sources.

## Decision

| Data                       | Source                                   | Licence                             |
| -------------------------- | ---------------------------------------- | ----------------------------------- |
| Live structures, war state | War API via our server proxy             | README terms; respect cache headers |
| Region art, map icons      | `clapfoot/warapi` `Images/`              | CC BY-NC 4.0                        |
| Hex layout table           | `notbadjon/foxhole-hexes`                | MIT                                 |
| Stockpile contents         | game clipboard export pasted by the user | user's own data                     |
| Item catalog               | `xurxogr/foxhole-stockpiles`             | MIT                                 |
| Recipes, vehicles          | foxhole.wiki.gg Cargo tables             | CC BY-NC-SA 4.0                     |
| Item icons                 | `GICodeWarrior/fir` icon set (Update 63) | **none** (Siege Camp art, fair use) |
| Road graph                 | LogiWaze `road_source.geojson`           | **none**                            |
| Sea graph                  | water pixels of our region art           | CC BY-NC 4.0 (derived, committed)   |
| Vehicle shippable size     | foxhole.wiki.gg Cargo `vehicles` table   | CC BY-NC-SA 4.0                     |
| Rail network               | entered by the user (ADR 0007)           | user's own data                     |

- The app is non-commercial and shows attribution in the UI and `public/ATTRIBUTION.txt`.
- LogiWaze road data is used for private local use only. The downloaded source and the
  generated graph are gitignored and never pushed or deployed publicly until its author
  gives permission. Without the graph the planner falls back to straight-line legs.
- The planner depends on our own graph format, so the road source can be replaced.
- Item icons are Siege Camp game art. FIR's code is MIT, but it offers the icons under fair
  use only, with no licence. They are packed into `public/items/atlas.webp` for this
  personal tool; decide whether to keep them before publishing the repo or a build.

## Amendment (2026-11-28): publishing on GitHub Pages

- Code is MIT (`LICENSE`); every non-code file keeps its upstream licence, listed per path
  in `LICENSES.md`. Full MIT notices ship in `public/THIRD_PARTY_NOTICES.txt` and the
  build emits the bundled npm licences.
- Item icons are published as fair use, credited in the UI and `ATTRIBUTION.txt`, and will
  be removed on request (issues on the repository).
- The road graph is now traced from the region art (`scripts/build-roads-from-art.ts`),
  so it is derived CC BY-NC data like the sea graph, committed and published. LogiWaze
  data is only a local reference for checking accuracy (`scripts/compare-roads.ts`) and is
  never loaded by the app, committed or deployed.

## Amendment (2026-12-01): roads from a road segmenter

- The road graph is now traced from road masks drawn by a small U-Net trained on our own
  machine (`scripts/roadseg/`). Its labels come only from the region art, our own tracer
  and our hand annotations. LogiWaze is never a training input, label, filter or model
  input; it stays a local score in `scripts/compare-roads.ts`.
- The masks (`scripts/roadseg/masks/`) are derived from the region art, so they are
  CC BY-NC 4.0 like `roads.bin`, and committed so the graph rebuilds without a GPU. Model
  weights and training inputs stay in the gitignored `.data-cache/roadseg/`.
- Paved town squares draw no streets, so road ends near a town base are joined to it
  across the square. These joins are routed over but not drawn on the map.

## Consequences

Ten regions added in Update 63 have no road data; legs there are flagged approximate.
Recipes are a re-runnable snapshot and may lag the game.
