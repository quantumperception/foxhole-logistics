# 3. Run planner rules

Date: 2026-11-27. Status: accepted.

## Decision

- A run has one destination and delivers either supplies or one vehicle. It ends at the
  destination. A start point is optional; without one the route begins at the best first stop.
- The optimiser minimises total active run time: travel, gathering and production timers.
- Production is modelled as "submit" and a later "collect" at the same site. A sequential
  plan is the exact baseline; an interleaving pass is kept only when it lowers total time.
- Gathering time counts, at a per-method rate from settings. Fields by default; mines are an
  optional toggle with a "stock not guaranteed" warning.
- Timers over 30 minutes split the run into phases; active and elapsed time are reported
  separately. The Mass Production Factory is only used when "allow MPF" is on.
- Queues are assumed empty and the plan says so.
- Imported stockpiles are used when pulling from them is faster than crafting. Age under
  6 h is used freely, 6-24 h with a warning, over 24 h ignored (both are settings).
- Cargo: one transport per run; a leg needing N loads costs 2N-1 traversals.
- Trucks drive; a leg may instead go truck, ship, truck between two friendly seaports
  (Seaport, icon 52) when that is quicker, or when no road joins the two ends. A seaport
  is only used when real roads (not a straight-line guess) lead to it. Ships sail over a
  water grid read from the region art (`public/map/sea.bin`). A ship leg costs the sailing
  time plus a fixed load and unload time at each port, and trucks and the ship each make
  their own number of trips. Ship speed, capacity and port time are estimates; a ship is
  assumed ready at the port; sea control and naval enemies are not modelled. Without the
  sea graph, no road path returns "no land route" plus the nearest friendly seaport.
  Blocked points remove road edges.
- Enemy-controlled road vertices are excluded in safe mode; neutral ones are allowed.
  Control is the owner of the nearest town base or relic base.
- Resource fields on enemy-held ground (same nearest-base rule) are never gathered from,
  in safe mode or not: the War API reports every field as neutral, so ownership of the
  ground is the only signal. A site whose nearby roads are all closed has no route rather
  than a straight-line estimate.
- The destination and start snap to the largest road network in reach, so a stray
  fragment of traced road next to a base does not cut it off. When nothing can reach the
  destination, the plan says so once instead of blaming each refinery or factory.
- Tech: everything is assumed unlocked; per-item toggles exclude what is not.
- Steps that need a player facility use pinned sites. When none has the needed capability
  the plan is returned incomplete with a prompt to pin one.
- Runs are saved per war with a check-off per step and "re-plan remaining steps".

## Amendment (2026-11-28): traced roads

- "Real roads" means the road graph traced from the region art (ADR 0001). It covers every
  region, including the ten added in Update 63.
- The art does not show road tiers, so every traced edge is dirt. A width-based tier
  heuristic is benchmarked against LogiWaze before it is adopted.
- Road ends that face each other across a gap of 40 m or less are joined, so bridges drawn
  faintly or not at all still connect; blocked points cut destroyed ones.

## Amendment (2026-11-30): ships, ports and route options

- A **port** is a friendly Seaport or a pinned site with the Dock capability. Loading or
  unloading takes 180 s at a Seaport and 270 s at a dock (mobile crane). Both are estimates.
- The user picks the ship per run: Barge (BMS Aquatipper), Freighter (BMS Ironship) or
  Light Freighter (Das Krokodil); Freighter is the default. Speeds are the wiki's (5.5, 6.2
  and 6.63 m/s). Capacity: Barge 15 slots plus one vehicle; Light Freighter 62; Freighter 310,
  an estimate that its five-shippable hold is filled with 60-crate containers.
- A ship is still assumed to be waiting at the first port, and every sea route option says
  so. Bringing the ship from a home port is not modelled.
- On a vehicle run, once the vehicle is built only a ship that can carry it (the Barge) may
  sail; otherwise those legs stay on land, or have no route.
- **Enemy coast** is water within about 650 m of an enemy town base, relic base or keep (an
  estimate of coastal gun range). Open sea far from any base is never enemy coast. With
  "Avoid enemy-held ground and coast" on, ships may not enter it, except the water within
  about 430 m of a port, so a port near the front can still load. With it off, sea legs may
  cross it and are flagged. Blocked points close water as well as roads.
- Straight-line guesses (no road data at one end) respect water. One that crosses more
  than about 220 m of open water on the water grid is no route, not a drive. One that stays
  on land may now join a point to a port, which supersedes "only real roads lead to a
  port"; without the water grid, guesses still never reach a port. When nothing joins the
  destination to a port, the plan says so and suggests pinning a dock on its shore, since
  islets without a Seaport are reached by landing on a beach.
- Sea paths are straightened over the water grid (any straight line that stays on
  navigable cells), and ships are timed on the straightened path that is drawn.
- Rivers are not routed on purpose. Wide river stretches and lakes are in the sea graph,
  narrow rivers mostly are not, and ships only sail between ports on connected water.
- **Route options**: after planning, the planner re-plans the same run (same stock) with
  every truck, with and without ships, and with every ship when the run sails or carries a
  vehicle, at most 10 plans. A ship option that never sails is shown once, as by road.
  Runs with more than 12 steps, or that took over 1.5 s to plan, compare only on request.
- **Recommendation** order: complete plans, then plans that meet the deadline, then least
  active time; within 60 s, no enemy coast and then fewer loads win. A switch is suggested
  only when it saves at least 60 s, or when it finishes the run or meets the deadline and
  the current plan does not.
- Allowing enemy ground is never a route option. When safe mode leaves no complete plan,
  the planner says what allowing it would give, and leaves the choice to the user.
- Truck, ship and ships on or off are stored on the run. Applying a route option re-plans
  the steps not ticked off, like "re-plan remaining steps".

## Amendment (2026-11-30): bridges, rail and vehicle sizes

- **Bridges** are kept in the road graph: `roads.bin` version 2 adds a flags byte per edge,
  and bit 0 marks a bridge. A bridge is road with water on both sides for at least about
  13 m, whether the tracing joined a gap over a river or followed a deck drawn in the art.
  Gap joins over dry land, ravines and narrow streams stay plain roads.
- A **destroyed bridge** cuts only that bridge's edges, so the road along the bank beside it
  stays open. Marks are stored as points and matched to the nearest bridge within about
  85 m; one that no longer matches a bridge (the graph was rebuilt) falls back to a blocked
  circle, so the crossing stays cut. Ships pass under bridges. Legs list the bridges they
  cross, and an open run warns when one of them is marked destroyed.
- **Rail** is entered by the user (ADR 0007): rail links between pinned rail stations, as
  straight links or drawn track. A straight link is timed as its straight length times
  1.3, the road guess's detour factor, and flagged as an estimate.
- A leg may go truck, train, truck between two rail stations when that is quicker or the
  only way, like truck, ship, truck between ports. A leg uses at most one of ship or train;
  chains are not modelled. Rail is used automatically, and route options compare with it
  off; options that may use rail but never do read as by road.
- A **train** is a BMS Black Bolt (8 m/s, from the recipe data) pulling 1 to 14 flatbed cars,
  default 4, a run setting. Each car takes one shippable: a 60-crate container (the same
  estimate as the Freighter) or one packaged vehicle. ESTIMATE: 60 s at each station plus
  45 s per car loaded or unloaded, with a crane assumed. The train is assumed waiting at
  the first station, and trucks and the train each make their own number of trips.
- Rail on enemy ground is closed in safe mode and flagged otherwise; blocked points cut rail
  as they cut roads. Straight links are checked along their line.
- **Vehicle sizes** come from the wiki's `shippable_size`. A flatbed car, a Barge and a
  Freighter each take a Medium or Large vehicle; the Light Freighter none; Extra Large,
  Unpackageable and unknown sizes never ride. This supersedes the Barge being the only
  ship that can carry the built vehicle. A vehicle riding a train is packaged and craned onto a flatbed car.

## Amendment (2026-12-02): stocked vehicle runs and self-delivery

- A vehicle run may also carry **cargo**: supplies by the crate that arrive with the
  vehicle. They are expanded and placed like a supplies run's items; the delivery needs
  both. This supersedes "supplies or one vehicle".
- **Self-delivery**: once the delivered vehicle exists (built, or picked up from stock) it
  moves the run, and the truck is only used before that.
  - A land vehicle with a road and an off-road speed drives itself when the user turns it
    on (off by default; a run setting). Its legs use its own speed, carry what is left in
    its own slots (2N-1 traversals when it needs N loads) and stay on land: no ship or
    train takes it. A vehicle with no slots that still has cargo to carry keeps the truck
    alongside, as before.
  - A naval vehicle always sails itself: from where it is built (or picked up) over the
    water grid to the destination, with no ports and no truck. Each end snaps to open water
    within about 320 m (a port uses its own water), so the destination must be a port or on
    the shore. Cargo ships use the wiki speed and hold above; other ships have no speed in
    the data, so ESTIMATE 5.5 m/s (the Barge's) is assumed and flagged, and their slots come
    from the vehicle data. A ship with no hold is planned without the cargo, which is
    reported as missing.
  - Trains and aircraft never move themselves; they keep the truck model.
- When a ship sails itself, the materials for it must reach a shipyard that can sail to
  the destination, rather than the destination itself.
