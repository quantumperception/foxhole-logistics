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
- **War report**: a region's running totals for the war from the War API: enlistments and
  each side's casualties. Summed over the regions for the war-wide totals.
- **Victory target**: the victory towns a side needs to win outright: the War API's
  configured number less one per scorched victory town.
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
- **Run**: one planned logistics trip to a single destination site, delivering supplies,
  one vehicle, or one vehicle loaded with supplies.
- **Stocked vehicle run**: a vehicle run whose vehicle arrives loaded with supplies (its
  **cargo**), e.g. a new truck driven to the front full of ammunition.
- **Self-delivery**: once the delivered vehicle exists it moves the run itself, so no truck
  goes with it. A land vehicle drives by road only and carries the cargo in its own slots;
  a ship sails from where it is built over the water grid. Ships always deliver themselves;
  land vehicles only when the user asks.
- **Task**: a unit of work in a run's requirement tree (gather, refine, produce, pick up,
  assemble, deliver). **Step**: a task placed at a chosen site, in order.
  **Leg**: the route between two consecutive steps.
- **Phase**: a part of a run separated from the next by a production timer over 30 minutes.
  **Active time** excludes those waits; **elapsed time** includes them.
- **Road graph**: the roads trucks can use, traced from road masks our road segmenter drew
  from the region art. Every edge has a tier (mud, dirt or paved); traced edges are dirt.
- **Square join**: a road graph edge across a paved town square, from a road end to the town
  base. Trucks drive it; the map does not draw it.
- **Blocked point**: a user mark that removes nearby road edges and water (e.g. a cratered
  road).
- **Bridge**: a stretch of road with water on both sides, longer than about 13 m. Named after
  its locality when that label says "Bridge" or "Crossing", else "Bridge near _locality_".
- **Destroyed bridge**: a bridge the user has marked down. It cuts only that bridge, never
  the road beside it; it is a state of the bridge, not a blocked point.
- **Port**: a place where cargo moves between truck and ship: a friendly Seaport or a dock.
- **Dock**: a pinned site capability marking a player-made place where ships load and unload.
- **Rail station**: a pinned site capability marking where trains load and unload.
- **Rail link**: user-entered rail joining two rail stations, or a rail station or junction to
  a junction. A **straight link** joins two stations and is timed as an estimate; **drawn
  track** follows the points the user drew.
- **Junction**: where the end of drawn track meets other drawn track. Nothing loads there.
  Tracks that only cross do not connect.
- **Broken link**: a rail link whose station or junction is gone. Kept, but unusable until
  fixed.
- **Terminal**: a port or a rail station: where cargo moves between truck and another
  transport.
- **Train**: a Black Bolt pulling 1-14 flatbed cars, chosen per run.
- **Shippable size**: Medium, Large, Extra Large or Unpackageable. It decides whether a
  vehicle fits on a flatbed car, a Barge or a Freighter.
- **Enemy coast**: water close to an enemy-held town base, relic base or keep.
- **Route option**: one way to do a whole run, differing in truck, ship, or whether ships
  or rail are used at all.
- **Recommendation**: the route option the planner suggests instead of the current one,
  and how much time it saves.
- **Item shorthand**: a player nickname for an item, e.g. "bmats" for Basic Materials or
  "hemats" for Heavy Explosive Powder. The item search accepts it like the item's name.
- **Snapshot**: the aggregated view of all regions, built in the browser from War API
  responses and refreshed on a poll. Each visitor has their own.

## Avoid

- "Base" on its own: say town base, relic base, keep, or bunker base (a pinned site).
- "Facility" for world structures: facilities are player-built, so they are pinned sites.
- "Inventory" for API data: the API has none; only imported stockpiles have contents.
- "Navigation option" or "alternative": say route option.
- "Line", "railway" or "track" on their own: say rail link, straight link or drawn track.
