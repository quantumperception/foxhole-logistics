# Licences

The source code is MIT ([LICENSE](LICENSE)). The files below are not ours and keep their
own licences. Foxhole Logistics is an unofficial, non-commercial fan tool, not affiliated
with or endorsed by Siege Camp.

| Path                                                                                | Source                                                                           | Licence                                                                        |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `public/map/regions/**`, `public/map/icons/**`                                      | Siege Camp, via [clapfoot/warapi](https://github.com/clapfoot/warapi) `Images/`  | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), modified      |
| `public/map/sea.bin`, `public/map/roads.bin`, `scripts/roadseg/masks/**`            | Derived from the region art above                                                | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)                |
| `src/shared/data/recipes.json`                                                      | [Foxhole Wiki](https://foxhole.wiki.gg) contributors                             | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), derived |
| `src/shared/data/item-names.json`, `src/shared/data/item-icon-atlas.json` (indices) | [xurxogr/foxhole-stockpiles](https://github.com/xurxogr/foxhole-stockpiles)      | MIT                                                                            |
| Hex layout table in `src/shared/regions.ts`                                         | [notbadjon/foxhole-hexes](https://github.com/notbadjon/foxhole-hexes)            | MIT                                                                            |
| GitHub mark in `src/client/ui.tsx`                                                  | [primer/octicons](https://github.com/primer/octicons)                            | MIT                                                                            |
| `public/items/atlas.webp`                                                           | Siege Camp game art, as processed by [FIR](https://github.com/GICodeWarrior/fir) | None: used as fair use                                                         |

Modifications: region images were converted to WebP and masked to their hex; map icons
were packed into an atlas and tinted with the War API's team colours; the sea and road
graphs were traced from the region art; recipes were extracted from the wiki's Cargo
tables into one JSON file, which stays under CC BY-NC-SA 4.0.

The full MIT notices for third-party code and data are in
[public/THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt). Licences of the bundled
npm packages are generated at build time.

## Content removal requests

If you own content used here and want it removed, open an issue on this repository. Item
icons in particular are used without a licence and will be removed on request.
