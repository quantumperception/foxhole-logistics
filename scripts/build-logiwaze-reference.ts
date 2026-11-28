// Converts LogiWaze's road source into a LOCAL reference graph for scripts/compare-roads.ts.
//
//   npx tsx scripts/build-logiwaze-reference.ts
//
// PRIVATE LOCAL USE ONLY. LogiWaze (github.com/NoUDerp/LogiWaze) publishes no licence, so
// both the downloaded source and this output stay in .data-cache/ (gitignored) and are
// never committed, deployed or loaded by the app. The app's road graph is traced from the
// region art instead: see scripts/build-roads-from-art.ts.
//
// Output layout: the FXRD road graph format, see scripts/build-roads-from-art.ts.

import { logiwazeRoads, writeRoads } from './road-sources'

const OUT = '.data-cache/logiwaze-roads.bin'

const raw = await logiwazeRoads(console.log)
await writeRoads(OUT, raw)
console.log(`wrote ${OUT}`)
