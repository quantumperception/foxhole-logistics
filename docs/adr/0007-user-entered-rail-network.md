# 7. User-entered rail network

Date: 2026-11-30. Status: accepted.

## Context

Trains move far more than trucks, but nothing we can deploy shows where track is. The War
API has no rail or station icons, the region art draws no track, and the Improved Map
Mod's rail layer has no licence (ADR 0001). Track is player-built and changes during a war,
so even a static map of it would go stale. If the planner is to use rail, the users have to
enter it.

## Decision

- **Stations are pinned sites** with a Rail station capability, like docks. A station can
  also be a facility, a dock and a stockpile holder.
- **A rail link joins two ends.** An end is a station, or a junction on other drawn track.
  Entering rail is meant to be cheap first and exact later:
  - A **straight link** between two stations takes two clicks and is timed as its straight
    length times 1.3, flagged as an estimate.
  - **Drawn track** follows the points the user clicks and is timed by its length. Drawing
    a link's track replaces its points; its ends stay.
- **Junctions** are where the end of drawn track snaps (within about 20 m) onto other drawn
  track. Nothing loads at a junction. Tracks that only cross never connect, as in the game,
  where branches split at switches.
- **Broken links are kept.** A link whose station is unpinned or loses the capability, or
  whose junction no longer lies on usable track, is drawn red and skipped by the planner,
  never deleted, so drawn work survives a mistake and heals when the station comes back.
- **Sharing is text.** "Copy rail network" puts readable JSON on the clipboard:

  ```json
  {
    "format": "foxhole-logistics/rail-network",
    "version": 1,
    "shard": "able",
    "warId": "...",
    "stations": [],
    "links": [],
    "destroyedBridges": []
  }
  ```

  Pasting it shows a preview before anything is written:
  - a station within about 40 m of one of my pinned sites is that site, which gains the
    capability;
  - between the same ends, drawn track replaces my straight link, and my drawn track is
    kept over theirs;
  - destroyed bridges are combined.

- An export from another war or shard is refused: track and bridge states do not survive a
  war. Unknown versions are refused with a message.
- Rail links live in this browser per war (`foxmap:rail-links:v1`) and in backups, like
  pinned sites and road blocks.

## Consequences

- Rail is only as good as what the regiment enters; straight links say so wherever their
  times appear.
- Exports pasted into Discord live on, so the format is versioned and a later version must
  keep reading version 1 or say clearly why it cannot.
- A shared server for rail is not needed: a static site (ADR 0004) can still share rail
  through the clipboard.
