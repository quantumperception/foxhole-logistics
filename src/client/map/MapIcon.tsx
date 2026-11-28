// A game map icon in regular HTML (hover cards, filters), drawn from the same sprite
// atlas the deck.gl icon layer uses.

import { queryOptions, useQuery } from '@tanstack/react-query'
import { assetUrl } from '../asset-url'
import { iconDef } from '#/shared/icon-catalog'
import type { StructureCategory } from '#/shared/icon-catalog'
import type { TeamId } from '#/shared/warapi-types'

interface Cell {
  x: number
  y: number
  width: number
  height: number
}

interface Atlas {
  cells: Record<string, Cell>
  width: number
  height: number
}

const atlasQuery = queryOptions({
  queryKey: ['map-icon-atlas'],
  queryFn: async (): Promise<Atlas> => {
    const res = await fetch(assetUrl('map/icons/atlas.json'))
    const cells = (await res.json()) as Record<string, Cell>
    // The atlas is packed with the same padding on every side as before the first cell.
    let width = 0
    let height = 0
    let pad = Infinity
    for (const c of Object.values(cells)) {
      width = Math.max(width, c.x + c.width)
      height = Math.max(height, c.y + c.height)
      pad = Math.min(pad, c.x, c.y)
    }
    return { cells, width: width + pad, height: height + pad }
  },
  staleTime: Infinity,
})

/** One recognisable icon per filter category. */
export const CATEGORY_ICON: Record<StructureCategory, string> = {
  base: 'MapIconTownBaseTier3',
  production: 'MapIconFactory',
  storage: 'MapIconStorageFacility',
  resource: 'MapIconSalvageMine',
  service: 'MapIconMedical',
  military: 'MapIconFort',
  other: 'MapIconSoulFactory',
}

export function MapIcon(props: {
  /** Atlas file stem, e.g. MapIconFactory. Use iconType for a War API structure. */
  iconFile?: string
  iconType?: number
  team?: TeamId
  size: number
  className?: string
}) {
  const atlas = useQuery(atlasQuery).data
  const file =
    props.iconFile ??
    (props.iconType !== undefined ? iconDef(props.iconType).iconFile : '')
  const cell =
    atlas?.cells[`${file}:${props.team ?? 'NONE'}`] ??
    atlas?.cells[`${file}:NONE`]
  const box = { width: props.size, height: props.size, flex: 'none' as const }
  if (!atlas || !cell) {
    return <span aria-hidden="true" style={box} className={props.className} />
  }
  const scale = props.size / cell.width
  return (
    <span
      aria-hidden="true"
      className={props.className}
      style={{
        ...box,
        backgroundImage: `url(${assetUrl('map/icons/atlas.png')})`,
        backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
        backgroundPosition: `-${cell.x * scale}px -${cell.y * scale}px`,
        backgroundRepeat: 'no-repeat',
      }}
    />
  )
}
