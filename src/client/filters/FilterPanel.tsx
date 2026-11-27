import { CATEGORY_LABELS } from '#/shared/icon-catalog'
import { TEAM_LABELS } from '#/shared/map-model'
import type { StructureCategory } from '#/shared/icon-catalog'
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

function Chip(props: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`rounded border px-2 py-1 text-xs transition-colors ${
        props.active
          ? 'border-zinc-500 bg-zinc-700 text-zinc-50'
          : 'border-zinc-700 bg-transparent text-zinc-500 hover:text-zinc-300'
      }`}
    >
      {props.label}
    </button>
  )
}

export function FilterPanel(props: {
  filter: FilterState
  onChange: (next: FilterState) => void
}) {
  const { filter, onChange } = props
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {ALL_TEAMS.map((t) => (
          <Chip
            key={t}
            label={TEAM_LABELS[t]}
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
