import type { Anchor } from '../structure-key'
import type { TeamId } from '../warapi-types'

export interface ItemNameRow {
  code: string
  /** English display name, as the game and the wiki show it. */
  name: string
  category: string | null
  /** Display names in other languages, keyed by language code, when they differ. */
  locales: Record<string, string>
  /** The game's one-line description of the item. */
  description?: string | null
  /** Cell index in the item icon atlas (public/items/atlas.webp); null when no icon. */
  icon?: number | null
}

/** Layout of the item icon atlas, written next to the catalog by the build script. */
export interface ItemIconAtlas {
  /** Cell size in pixels. */
  cell: number
  cols: number
  rows: number
  count: number
}

export interface StockpileItem {
  /** Catalog code name; null when the row could not be resolved (kept, never dropped). */
  code: string | null
  /** English display name when resolved, otherwise the name as pasted. */
  name: string
  quantity: number
  /** Quantity counts crates rather than loose items. */
  crated: boolean
  category: string | null
}

export interface Stockpile {
  id: string
  schema: 1
  shard: string
  warId: string
  /** Structure key or pinned-site id the stockpile is attached to. */
  siteId: string
  /** Where the structure was at import, to rebind if its key changes. Null for pinned sites. */
  anchor: Anchor | null
  teamAtImport: TeamId
  /** Stockpile name from the export ("Public" or a reserve stockpile name). */
  name: string
  header: {
    hexDisplay: string
    town: string
    typeDisplay: string
    exportedAtRaw: string | null
  }
  /** Browser clock at import: the only trusted source for the stockpile's age. */
  importedAt: number
  items: Array<StockpileItem>
  invalidated?: { reason: 'owner-changed'; at: number; newTeam: TeamId }
  rawText: string
}
