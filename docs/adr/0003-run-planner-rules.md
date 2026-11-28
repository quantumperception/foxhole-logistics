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
