# Foxhole Logistics

Personal, non-commercial live map and logistics run planner for Foxhole.

- **Live map**: every region and structure from the public War API, with hover details
  (type, owner, town, flags, services in the same town).
- **Stockpiles**: paste the game's "copy to clipboard" stockpile export; it attaches itself
  to the right structure and shows on hover with its age.
- **Run planner**: pick a destination and supplies (from a categorised picker with icons,
  costs and descriptions) or a vehicle; get a routed, step-by-step
  plan (gather, refine, produce, pick up, deliver) drawn on the map.
- **Pinned sites**: mark player facilities and bunker bases the API cannot show.

Domain terms are in [CONTEXT.md](CONTEXT.md); decisions are in [docs/adr](docs/adr).
Everything you enter is stored in your browser only.

## Run it

```powershell
npm install
npm run dev
```

Then open http://localhost:3000.

## Checks

```powershell
npx vitest --run
npm run typecheck
npm run lint
npx prettier --check .
```

## Data scripts

Outputs of the first three are committed; re-run them after a game update.

| Script                                     | What it builds                                       |
| ------------------------------------------ | ---------------------------------------------------- |
| `npx tsx scripts/build-assets.ts`          | Region images and the icon atlas (`public/map`)      |
| `npx tsx scripts/build-recipes.ts`         | Recipes and vehicles (`src/shared/data`)             |
| `npx tsx scripts/build-item-catalog.ts`    | Item names, descriptions and the item icon atlas     |
| `npx tsx scripts/build-roads.ts`           | Road graph (`public/map/roads.bin`), **private**     |
| `npx tsx scripts/build-sea.ts`             | Sea graph from the region art (`public/map/sea.bin`) |
| `npx tsx scripts/capture-fixtures.ts`      | Live API responses for tests                         |
| `npx tsx scripts/plan-cli.ts "<town>" ...` | Plan a run from the command line                     |

## Road data is private

The road graph comes from LogiWaze, which publishes no licence. `public/map/roads.bin` and
`.data-cache/` are gitignored: do not commit them or deploy them publicly without the
author's permission. Without the graph the planner still works, using straight-line
estimates. See [docs/adr/0001-data-sources-and-licensing.md](docs/adr/0001-data-sources-and-licensing.md).

## Known limits

- Trucks drive; ships sail between friendly seaports when that is quicker or the only
  way. Bridges, ferries and rail are not modelled (block a road by right-clicking the map).
- Sea lanes are read from the region art as a coarse grid, so shallows, reefs and ship
  draught are ignored. Ship speed, capacity and port loading time are estimates, and a
  ship is assumed to be waiting at the port.
- Ten regions added in Update 63 have no road data; legs there are estimates.
- Gathering rates, hammer build times and the mud-road speed are estimates.
- Tech unlocks and production queues are not available from any API.

## Licensing

The code is MIT ([LICENSE](LICENSE)). Game art, map data and recipes keep their own
licences, listed per path in [LICENSES.md](LICENSES.md); most are non-commercial, so this
site stays non-commercial. Item icons are Siege Camp art used as fair use.

**Content removal requests:** open an issue on this repository.

## Credits

See [public/ATTRIBUTION.txt](public/ATTRIBUTION.txt). Foxhole is © Siege Camp. This is an
unofficial fan tool.
