import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { WarApiMapData, WarApiWar } from '#/shared/warapi-types'

const read = <T>(name: string): T =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`./warapi/${name}`, import.meta.url)),
      'utf8',
    ),
  ) as T

/** Live War API responses captured by scripts/capture-fixtures.ts. */
export const fixtures = {
  maps: read<Array<string>>('maps.json'),
  war: read<WarApiWar>('war.json'),
  dynamic: read<Record<string, WarApiMapData>>('dynamic.json'),
  statics: read<Record<string, WarApiMapData>>('static.json'),
}
