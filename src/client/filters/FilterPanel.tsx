import { useMemo } from 'react'
import { TEAM_BG } from '../hover/StructureInfo'
import { CATEGORY_ICON, MapIcon } from '../map/MapIcon'
import { CATEGORY_LABELS } from '#/shared/icon-catalog'
import { TEAM_LABELS } from '#/shared/map-model'
import type { ReactNode } from 'react'
import type { StructureCategory } from '#/shared/icon-catalog'
import type { MapStructure } from '#/shared/map-model'
import type { TeamId } from '#/shared/warapi-types'

export interface FilterState {
  teams: Set<TeamId>
  categories: Set<StructureCategory>
}

export const ALL_TEAMS: Array<TeamId> = ['WARDENS', 'COLONIALS', 'NONE']
export const ALL_CATEGORIES = Object.keys(
  CATEGORY_LABELS,
) as Array<StructureCategory>

export const DEFAULT_FILTER: FilterState = {
  teams: new Set(ALL_TEAMS),
  categories: new Set(ALL_CATEGORIES),
}

function toggled<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

export function Chip(props: {
  label: string
  active: boolean
  onClick: () => void
  title?: string
  icon?: ReactNode
  /** Small count shown after the label. */
  count?: number
  /** Team colour swatch shown before the label. */
  swatch?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      title={props.title}
      onClick={props.onClick}
      className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs ${
        props.active
          ? 'border-ink-500 bg-ink-700/80 text-ink-50'
          : 'border-ink-700 bg-transparent text-ink-500 hover:border-ink-600 hover:text-ink-300'
      }`}
    >
      {props.swatch && (
        <span
          className={`size-2 rounded-full ${props.swatch} ${props.active ? '' : 'opacity-40'}`}
        />
      )}
      {props.icon && (
        <span className={props.active ? '' : 'opacity-40 grayscale'}>
          {props.icon}
        </span>
      )}
      {props.label}
      {props.count !== undefined && (
        <span className="tabular-nums text-ink-500">
          {props.count.toLocaleString('en-US')}
        </span>
      )}
    </button>
  )
}

export function FilterPanel(props: {
  filter: FilterState
  onChange: (next: FilterState) => void
  /** Every structure, unfiltered, for the counts on each chip. */
  structures: ReadonlyArray<MapStructure>
}) {
  const { filter, onChange } = props
  const counts = useMemo(() => {
    const teams = new Map<TeamId, number>()
    const categories = new Map<StructureCategory, number>()
    for (const s of props.structures) {
      teams.set(s.team, (teams.get(s.team) ?? 0) + 1)
      categories.set(s.def.category, (categories.get(s.def.category) ?? 0) + 1)
    }
    return { teams, categories }
  }, [props.structures])
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {ALL_TEAMS.map((t) => (
          <Chip
            key={t}
            label={TEAM_LABELS[t]}
            swatch={TEAM_BG[t]}
            count={counts.teams.get(t) ?? 0}
            active={filter.teams.has(t)}
            onClick={() =>
              onChange({ ...filter, teams: toggled(filter.teams, t) })
            }
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {ALL_CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={CATEGORY_LABELS[c]}
            icon={<MapIcon iconFile={CATEGORY_ICON[c]} size={14} />}
            count={counts.categories.get(c) ?? 0}
            active={filter.categories.has(c)}
            onClick={() =>
              onChange({
                ...filter,
                categories: toggled(filter.categories, c),
              })
            }
          />
        ))}
      </div>
    </div>
  )
}
