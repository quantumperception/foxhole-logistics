# Foxhole Logistics: domain language

Non-commercial fan web app for one regiment, hosted publicly as a static site: a live
Foxhole world map with stockpile import and a logistics run planner. Use these terms in
code, tests and UI. Decisions live in `docs/adr/`.

## Terms

- **Shard**: a game server with its own War API host: Able, Baker, Charlie (Live-1 to 3)
  or the Dev Branch. Able by default; the user picks one in the sidebar.
- **War**: one conquest, identified by `warId` / `warNumber`. User data is scoped to a war.
- **Region**: one hexagonal map area (53 on Able), identified by its War API name
  (e.g. `DeadLandsHex`). Has a display name (e.g. "Deadlands").
- **Structure**: a world building reported by the War API (town base, refinery, depot, ...).
  Identified by a **structure key** derived from region, family and position.
- **Family**: structures that are the same thing at different tiers (town base T1-T3).
- **Town**: the nearest Major map label to a structure; groups a town's **services**.
  **Locality**: the nearest label of any kind; used for display.
- **Pinned site**: a place the user marks that the API does not show: a player facility, a
  bunker base, or other. Has a kind and capabilities. Can be a delivery destination, a
  production site, and a stockpile holder.
- **Site**: any place a task can happen: a structure or a pinned site.
- **Stockpile**: a named inventory imported from the game's clipboard export, attached to a
  site. Not available from any API.
- **Run**: one planned logistics trip to a single destination site, delivering either
  supplies or one vehicle.
- **Task**: a unit of work in a run's requirement tree (gather, refine, produce, pick up,
  assemble, deliver). **Step**: a task placed at a chosen site, in order.
  **Leg**: the route between two consecutive steps.
- **Phase**: a part of a run separated from the next by a production timer over 30 minutes.
  **Active time** excludes those waits; **elapsed time** includes them.
- **Road graph**: the roads trucks can use, traced from the region art. Every edge has a
  tier (mud, dirt or paved); traced edges are dirt.
- **Blocked point**: a user mark that removes nearby road edges and water (e.g. a destroyed
  bridge).
- **Port**: a place where cargo moves between truck and ship: a friendly Seaport or a dock.
- **Dock**: a pinned site capability marking a player-made place where ships load and unload.
- **Enemy coast**: water close to an enemy-held town base, relic base or keep.
- **Route option**: one way to do a whole run, differing in truck, ship, or whether ships
  are used at all.
- **Recommendation**: the route option the planner suggests instead of the current one,
  and how much time it saves.
- **Snapshot**: the aggregated view of all regions, built in the browser from War API
  responses and refreshed on a poll. Each visitor has their own.

## Avoid

- "Base" on its own: say town base, relic base, keep, or bunker base (a pinned site).
- "Facility" for world structures: facilities are player-built, so they are pinned sites.
- "Inventory" for API data: the API has none; only imported stockpiles have contents.
- "Navigation option" or "alternative": say route option.
