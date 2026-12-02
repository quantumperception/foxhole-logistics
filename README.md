# Foxhole Logistics

Non-commercial fan web app for one regiment, hosted publicly as a static site: a live
Foxhole world map with stockpile import and a logistics run planner.

- **Live map**: every region and structure from the public War API, with hover details
  (type, owner, town, flags, services in the same town).
- **Stockpiles**: paste the game's "copy to clipboard" stockpile export; it attaches itself
  to the right structure and shows on hover with its age.
- **Run planner**: pick a destination and supplies (from a categorised picker with icons,
  costs and descriptions), a vehicle, or a vehicle loaded with supplies; get a routed,
  step-by-step plan (gather, refine, produce, pick up, deliver) drawn on the map. A
  delivered vehicle can drive itself there with its cargo, and ships sail themselves.
- **Pinned sites**: mark player facilities and bunker bases the API cannot show.

## How to use it

1. **Pick your faction** in the header. Plans only use your side's buildings.
2. **Choose a destination**: click a base or pinned site on the map and press
   **Deliver here** (also on the right-click menu).
3. **Say what to deliver**: add supplies by the crate, or choose one vehicle (optionally
   loaded with supplies, and driven there by itself), and pick the truck you haul with.
4. **Plan run**: you get the steps in order (gather, refine, make, pick up, deliver),
   the route on the map and the total time. Tick steps off as you go, and re-plan the
   rest when the front moves or a bridge goes down.

Refineries, factories, Mass Production Factories and resource fields come from the live
War API, so you never enter them. Only your side's buildings are used, and resource
fields on enemy-held ground are never used. Pin a site only for things the API cannot
show: player-built facilities, docks and rail stations. If a plan says nothing can reach
the destination, the base is off the road network; pick one on a road, or use a Seaport
or pinned dock for islands.

Domain terms are in [CONTEXT.md](CONTEXT.md); decisions are in [docs/adr](docs/adr).
Everything you enter is stored in your browser only. The public site counts visits and
feature use (plans made, stockpiles imported, sites pinned) through cookieless
[Umami](https://umami.is) analytics; nothing you type or import is sent.

## Run it

```powershell
npm install
npm run dev
```

Then open http://localhost:3000. The browser talks to the War API directly; there is no
server.

## Deploy

Every push to `main` deploys to GitHub Pages through `.github/workflows/pages.yml` (set
the repository's Pages source to GitHub Actions). Usage counts are on only when the
repository variable `UMAMI_WEBSITE_ID` holds the site's Umami Cloud website ID
([ADR 0005](docs/adr/0005-usage-analytics.md)). To try the Pages build locally:

```powershell
$env:BASE_PATH = '/foxhole-logistics/'; npm run build
```

The site is in `dist/client`.

## Checks

```powershell
npx vitest --run
npm run typecheck
npm run lint
npx prettier --check .
```

## Data scripts

Outputs of the build scripts are committed; re-run them after a game update. CI never runs
them.

| Script                                        | What it builds                                          |
| --------------------------------------------- | ------------------------------------------------------- |
| `npx tsx scripts/build-assets.ts`             | Region images and the icon atlas (`public/map`)         |
| `npx tsx scripts/build-recipes.ts`            | Recipes and vehicles (`src/shared/data`)                |
| `npx tsx scripts/build-item-catalog.ts`       | Item names, descriptions and the item icon atlas        |
| `npx tsx scripts/build-roads-from-art.ts`     | Road graph from the road masks (`public/map/roads.bin`) |
| `npx tsx scripts/build-sea.ts`                | Sea graph from the region art (`public/map/sea.bin`)    |
| `npx tsx scripts/build-logiwaze-reference.ts` | LogiWaze roads in `.data-cache/`, **local only**        |
| `npx tsx scripts/compare-roads.ts`            | Accuracy of the traced roads against LogiWaze           |
| `npx tsx scripts/capture-fixtures.ts`         | Live API responses for tests                            |
| `npx tsx scripts/plan-cli.ts "<town>" ...`    | Plan a run from the command line                        |

## Roads

The road graph is traced from road masks that a small segmentation model, trained only on
our own labels, drew from the region art ([scripts/roadseg](scripts/roadseg/README.md)). It
is derived from the art, so it is published under the art's CC BY-NC licence. The art does
not show road tiers, so every road counts as dirt. LogiWaze, which publishes no licence, is
used only locally to measure the traced roads' accuracy; its data stays in the gitignored
`.data-cache/` and is never committed or deployed. See
[docs/adr/0001-data-sources-and-licensing.md](docs/adr/0001-data-sources-and-licensing.md).

## Known limits

- Trucks drive; ships sail between friendly ports (Seaports, or pinned sites marked as
  docks), and trains run between your rail stations, when that is quicker or the only way.
  A leg uses at most one ship or train, and ferries are not modelled. Right-click the map to
  block a road or a stretch of water, or to mark a bridge destroyed.
- Rail is not on any map or API, so you enter it: pin rail stations, link them, and draw
  the track for exact times (straight links are estimates). Share it with your regiment as
  text from My data. Station loading times and train capacity are estimates, and a train
  is assumed to be waiting at the first station.
- Bridges are found where the traced road has water on both sides; a bridge over a ravine
  is a plain road (block it with a road block). A flatbed truck never carries a vehicle:
  vehicles are driven, shipped or put on a train.
- A vehicle that drives itself stays on roads; one that sails itself needs a destination
  on the water. Most warships have no speed in the data, so their sailing time is an
  estimate.
- Sea lanes are read from the region art as a coarse grid, so shallows, reefs, narrow
  rivers and ship draught are ignored. Ship speeds come from the wiki; Freighter capacity,
  port loading time and enemy-coast range are estimates, and a ship is assumed to be
  waiting at the port.
- Roads are traced from the map art: every road counts as dirt, and a few may be missing or
  join where the game has no bridge (block them by right-clicking the map).
- Who holds the ground is the owner of the nearest town base, relic base or keep, so it can
  be wrong right at a hex border or a front line that runs between bases.
- Bases off the traced roads, or on a stretch of road that joins nothing else, cannot be
  reached by truck; deliver to a nearby base on a road, or by ship to a Seaport or dock.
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
