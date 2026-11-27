// Shared content for the hover card and the pinned detail drawer.

import { flagLabels } from '#/shared/flags'
import { TEAM_LABELS } from '#/shared/map-model'
import { townServices } from '#/shared/town-assignment'
import type { MapStructure } from '#/shared/map-model'
import type { TeamId } from '#/shared/warapi-types'

export const TEAM_TEXT: Record<TeamId, string> = {
  WARDENS: 'text-sky-300',
  COLONIALS: 'text-lime-300',
  NONE: 'text-zinc-300',
}

export function StructureInfo(props: {
  structure: MapStructure
  /** Structures of the same region, to list the town's services. */
  regionStructures: ReadonlyArray<MapStructure>
}) {
  const s = props.structure
  const flags = flagLabels(s.flags)
  const services = townServices(props.regionStructures, s.town)
  const place =
    s.locality && s.locality !== s.town && s.town
      ? `${s.locality}, near ${s.town}`
      : (s.locality ?? s.town)

  return (
    <div className="space-y-2 text-sm">
      <div>
        <div className="font-semibold text-zinc-50">{s.def.name}</div>
        <div className="text-zinc-400">
          {place ? `${place} · ` : ''}
          {s.regionDisplayName}
        </div>
      </div>
      <div className={TEAM_TEXT[s.team]}>{TEAM_LABELS[s.team]}</div>
      {flags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {flags.map((f) => (
            <span
              key={f}
              className="rounded bg-amber-500/20 px-1.5 py-0.5 text-xs text-amber-200"
            >
              {f}
            </span>
          ))}
        </div>
      )}
      {services.length > 0 && (
        <div>
          <div className="text-xs uppercase tracking-wide text-zinc-500">
            In {s.town}
          </div>
          <div className="text-zinc-200">
            {services
              .map((v) => (v.count > 1 ? `${v.label} ×${v.count}` : v.label))
              .join(', ')}
          </div>
        </div>
      )}
      {s.regionStale && (
        <div className="text-xs text-orange-300">
          This region's data is stale: the last update failed.
        </div>
      )}
    </div>
  )
}
