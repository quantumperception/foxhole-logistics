// Controls floating on the map: the Show and Layers panel, and animated zoom buttons.

import { useEffect, useRef, useState } from 'react'
import { Layers, Maximize2, Minus, Plus } from 'lucide-react'
import { FilterPanel } from '../filters/FilterPanel'
import { SectionTitle } from '../ui'
import { LayerPanel } from './LayerPanel'
import { mapView } from './map-view'
import type { FilterState } from '../filters/FilterPanel'
import type { MapLayerSettings } from './layer-settings'
import type { ImmManifest } from '#/shared/imm'
import type { MapStructure } from '#/shared/map-model'
import type { ReactNode } from 'react'

function ControlButton(props: {
  label: string
  onClick: () => void
  children: ReactNode
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      onClick={props.onClick}
      className={`flex size-8 items-center justify-center text-ink-300 hover:bg-ink-800 hover:text-ink-50 ${
        props.pressed ? 'bg-ink-800 text-khaki-300' : ''
      }`}
    >
      {props.children}
    </button>
  )
}

export function MapControls(props: {
  filter: FilterState
  onFilterChange: (next: FilterState) => void
  /** Every structure, unfiltered, for the chip counts. */
  structures: ReadonlyArray<MapStructure>
  visibleCount: number
  layers: MapLayerSettings
  immManifest: ImmManifest | null
  roadsMissing: boolean
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Esc or a click elsewhere closes the panel.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const count = `${props.visibleCount.toLocaleString('en-US')} / ${props.structures.length.toLocaleString('en-US')}`

  return (
    <div
      ref={rootRef}
      className="absolute right-3 top-3 z-20 flex items-start gap-2"
      // Clicks here are not map clicks (the map closes its menu on click).
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {open && (
        <div
          role="dialog"
          aria-label="Show and layers"
          className="panel max-h-[calc(100vh-6rem)] w-80 space-y-4 overflow-y-auto rounded-sm p-3"
        >
          <section className="space-y-1.5">
            <SectionTitle
              aside={
                <span className="text-[11px] tabular-nums text-ink-500">
                  {count}
                </span>
              }
            >
              Show
            </SectionTitle>
            <FilterPanel
              filter={props.filter}
              onChange={props.onFilterChange}
              structures={props.structures}
            />
          </section>
          <section className="space-y-1.5">
            <SectionTitle>Layers</SectionTitle>
            <LayerPanel
              layers={props.layers}
              immManifest={props.immManifest}
              roadsMissing={props.roadsMissing}
            />
          </section>
        </div>
      )}
      <div
        data-tour="filters"
        className="panel flex flex-col divide-y divide-ink-700 overflow-hidden rounded-sm"
      >
        <ControlButton
          label="Show and layers"
          pressed={open}
          onClick={() => setOpen((o) => !o)}
        >
          <Layers className="size-4" />
        </ControlButton>
        <ControlButton label="Zoom in" onClick={() => mapView.zoomBy(1)}>
          <Plus className="size-4" />
        </ControlButton>
        <ControlButton label="Zoom out" onClick={() => mapView.zoomBy(-1)}>
          <Minus className="size-4" />
        </ControlButton>
        <ControlButton label="Show the whole map" onClick={mapView.reset}>
          <Maximize2 className="size-3.5" />
        </ControlButton>
      </div>
    </div>
  )
}
