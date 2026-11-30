// Create or edit a pinned site: a place the War API does not show.

import { useMemo, useState } from 'react'
import { Button, Dialog, SectionTitle, inputClass } from '../ui'
import { PINNED_KIND_LABELS, facilityCapabilities } from '#/shared/pinned-site'
import {
  DOCK_CAPABILITY,
  RAIL_STATION_CAPABILITY,
  capabilityOf,
} from '#/shared/planner/site-kinds'
import type { PinnedSite, PinnedSiteKind } from '#/shared/pinned-site'
import type { RecipeData } from '#/shared/planner/recipe-types'

interface Props {
  data: RecipeData
  site: PinnedSite
  isNew: boolean
  onSave: (site: PinnedSite) => void
  onDelete: () => void
  onClose: () => void
}

export function PinSiteDialog(props: Props) {
  const [name, setName] = useState(props.site.name)
  const [kind, setKind] = useState<PinnedSiteKind>(props.site.kind)
  const [caps, setCaps] = useState(() => new Set(props.site.capabilities))
  const groups = useMemo(() => facilityCapabilities(props.data), [props.data])

  const toggle = (cap: string, base?: string) =>
    setCaps((prev) => {
      const next = new Set(prev)
      if (next.has(cap)) next.delete(cap)
      else {
        next.add(cap)
        // An upgrade implies the building it sits on.
        if (base) next.add(base)
      }
      return next
    })

  return (
    <Dialog
      title={props.isNew ? 'Pin a site' : 'Edit pinned site'}
      onClose={props.onClose}
      wide
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim() === '') return
          props.onSave({
            ...props.site,
            name: name.trim(),
            kind,
            capabilities: [...caps].sort(),
          })
        }}
      >
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="space-y-1">
            <SectionTitle>Name</SectionTitle>
            <input
              autoFocus
              className={inputClass}
              value={name}
              placeholder="e.g. Regiment tank facility"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="space-y-1">
            <SectionTitle>Kind</SectionTitle>
            <select
              className={inputClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as PinnedSiteKind)}
            >
              {(Object.keys(PINNED_KIND_LABELS) as Array<PinnedSiteKind>).map(
                (k) => (
                  <option key={k} value={k}>
                    {PINNED_KIND_LABELS[k]}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>

        <div className="space-y-1">
          <SectionTitle>Logistics</SectionTitle>
          <label className="flex items-start gap-2 text-xs text-ink-100">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={caps.has(DOCK_CAPABILITY)}
              onChange={() => toggle(DOCK_CAPABILITY)}
            />
            <span>
              Dock: ships load and unload here
              <span className="block text-ink-400">
                The planner can use it as a port, like a friendly Seaport, with
                slower crane loading. It must be within about 300 m of open
                water.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs text-ink-100">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={caps.has(RAIL_STATION_CAPABILITY)}
              onChange={() => toggle(RAIL_STATION_CAPABILITY)}
            />
            <span>
              Rail station: trains load and unload here
              <span className="block text-ink-400">
                Rail links start and end at rail stations. Right-click it on the
                map to link it to another station or draw the track. A crane is
                assumed.
              </span>
            </span>
          </label>
        </div>

        <div className="space-y-1">
          <SectionTitle>What it has</SectionTitle>
          <p className="text-xs text-ink-400">
            Tick the buildings and upgrades at this site. The planner routes
            facility steps through sites that have what a recipe needs. A bunker
            base used only as a destination needs none.
          </p>
          <div className="max-h-72 space-y-2 overflow-y-auto rounded border border-ink-800 p-2">
            {groups.map((g) => {
              const base = capabilityOf(g.source, null)
              return (
                <div key={g.source} className="text-xs">
                  <label className="flex items-center gap-2 font-medium text-ink-100">
                    <input
                      type="checkbox"
                      checked={caps.has(base)}
                      onChange={() => toggle(base)}
                    />
                    {g.source}
                  </label>
                  {g.upgrades.length > 0 && (
                    <div className="ml-6 mt-1 flex flex-wrap gap-x-4 gap-y-1 text-ink-300">
                      {g.upgrades.map((u) => {
                        const cap = capabilityOf(g.source, u)
                        return (
                          <label key={u} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={caps.has(cap)}
                              onChange={() => toggle(cap, base)}
                            />
                            {u}
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="flex justify-between gap-2">
          <div>
            {!props.isNew && (
              <Button variant="danger" onClick={props.onDelete}>
                Delete site
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button onClick={props.onClose}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              disabled={name.trim() === ''}
            >
              Save site
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
