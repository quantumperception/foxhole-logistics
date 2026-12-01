// Page state kept in the URL (ADR 0008): the tab, the selected site, the open saved run,
// the shard and the hidden map filters. Each value has its own hook, so a change
// re-renders only what reads it.

import { useCallback } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { CATEGORY_LABELS } from '#/shared/icon-catalog'
import { isShardId } from '#/shared/live/shards'
import type { FilterState } from './filters/FilterPanel'
import type { StructureCategory } from '#/shared/icon-catalog'
import type { ShardId } from '#/shared/live/shards'
import type { TeamId } from '#/shared/warapi-types'

export type Tab = 'site' | 'plan' | 'data'

export interface PageSearch {
  /** Absent: the map tab. */
  tab?: 'plan' | 'data'
  /** Selected structure key or pinned site id. */
  sel?: string
  /** Id of the open saved run. */
  run?: string
  shard?: ShardId
  /** Hidden teams and structure categories, lower case, comma-separated. */
  hide?: string
}

const TEAMS: ReadonlyArray<TeamId> = ['WARDENS', 'COLONIALS', 'NONE']
const CATEGORIES = Object.keys(CATEGORY_LABELS) as Array<StructureCategory>

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== ''
    ? v
    : typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : undefined

/** Keeps the params this app understands, dropping anything malformed. */
export function validatePageSearch(raw: Record<string, unknown>): PageSearch {
  const out: PageSearch = {}
  if (raw.tab === 'plan' || raw.tab === 'data') out.tab = raw.tab
  const sel = text(raw.sel)
  if (sel) out.sel = sel
  const run = text(raw.run)
  if (run) out.run = run
  if (isShardId(raw.shard)) out.shard = raw.shard
  const hide = text(raw.hide)
  if (hide) {
    const normalized = serializeHidden(parseHidden(hide))
    if (normalized) out.hide = normalized
  }
  return out
}

/** Map filters from the `hide` param: everything is shown unless listed. */
export function parseHidden(hide: string | undefined): FilterState {
  const hidden = new Set(
    (hide ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
  return {
    teams: new Set(TEAMS.filter((t) => !hidden.has(t.toLowerCase()))),
    categories: new Set(CATEGORIES.filter((c) => !hidden.has(c))),
  }
}

/** The `hide` param for these filters; undefined when nothing is hidden. */
export function serializeHidden(filter: FilterState): string | undefined {
  const hidden = [
    ...TEAMS.filter((t) => !filter.teams.has(t)).map((t) => t.toLowerCase()),
    ...CATEGORIES.filter((c) => !filter.categories.has(c)),
  ]
  return hidden.length > 0 ? hidden.join(',') : undefined
}

export const useTab = (): Tab =>
  useSearch({ from: '/', select: (s) => s.tab ?? 'site' })
export const useSelectedParam = (): string | null =>
  useSearch({ from: '/', select: (s) => s.sel ?? null })
export const useRunParam = (): string | null =>
  useSearch({ from: '/', select: (s) => s.run ?? null })
export const useShardParam = (): ShardId | null =>
  useSearch({ from: '/', select: (s) => s.shard ?? null })
export const useHiddenParam = (): string | null =>
  useSearch({ from: '/', select: (s) => s.hide ?? null })

export type PagePatch = { [K in keyof PageSearch]?: PageSearch[K] | null }

/**
 * Changes page params; null removes one. Replaces the history entry unless `push`
 * (only tab changes push, so Back returns from a tab without replaying every click).
 */
export function useSetPageSearch() {
  const navigate = useNavigate({ from: '/' })
  return useCallback(
    (patch: PagePatch, options?: { push?: boolean }) =>
      void navigate({
        to: '/',
        search: (prev: PageSearch) => {
          const next: Record<string, unknown> = { ...prev }
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) delete next[k]
            else next[k] = v
          }
          return next
        },
        replace: !options?.push,
      }),
    [navigate],
  )
}
