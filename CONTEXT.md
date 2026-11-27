# Foxhole Logistics: domain language

Personal, non-commercial web app: a live Foxhole world map with stockpile import and a
logistics run planner. Use these terms in code, tests and UI. Decisions live in `docs/adr/`.

## Terms

- **Shard**: a game server (Able by default). Config value, not a UI concept yet.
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
- **Blocked point**: a user mark that removes nearby road edges (e.g. a destroyed bridge).
- **Snapshot**: the server's aggregated view of all regions, polled by the client.

## Avoid

- "Base" on its own: say town base, relic base, keep, or bunker base (a pinned site).
- "Facility" for world structures: facilities are player-built, so they are pinned sites.
- "Inventory" for API data: the API has none; only imported stockpiles have contents.
