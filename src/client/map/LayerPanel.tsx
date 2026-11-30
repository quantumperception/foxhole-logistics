// Toggles for the map's layers. Improved Map Mod toggles only appear when this build has
// the processed IMM layers (never in public deploys until the author agrees).

import { Chip } from '../filters/FilterPanel'
import { layerStore } from './layer-settings'
import type { MapLayerSettings } from './layer-settings'
import type { ImmManifest } from '#/shared/imm'
import { manifestLayers, toggleOverlay } from '#/shared/imm'

const TOGGLES: Array<{
  key: keyof Omit<MapLayerSettings, 'immBase' | 'immOverlays'>
  label: string
  title: string
}> = [
  {
    key: 'territory',
    label: 'Territory',
    title: 'Shade each town area by the side holding its base',
  },
  {
    key: 'territoryBorders',
    label: 'Town borders',
    title: 'Thin lines between town areas',
  },
  { key: 'hexBorders', label: 'Hex borders', title: 'Region outlines' },
  { key: 'townNames', label: 'Towns', title: 'Major town names' },
  {
    key: 'localities',
    label: 'Localities',
    title: 'Minor place names (when zoomed in)',
  },
  { key: 'structures', label: 'Icons', title: 'Structure icons' },
  {
    key: 'victoryBases',
    label: 'Victory towns',
    title: 'Circle the towns that count toward winning the war',
  },
  {
    key: 'grid',
    label: 'Grid',
    title: 'Map grid with letters and numbers (when zoomed in)',
  },
  {
    key: 'tracedRoads',
    label: 'Roads (traced)',
    title: 'The road network the planner routes on, coloured by road tier',
  },
  {
    key: 'bridges',
    label: 'Bridges',
    title:
      'Bridges on the traced roads (when zoomed in). Right-click one to mark it destroyed',
  },
  {
    key: 'rail',
    label: 'Rail',
    title:
      'Your rail links: drawn track dark, straight estimates orange, broken links red',
  },
]

export function LayerPanel(props: {
  layers: MapLayerSettings
  immManifest: ImmManifest | null
  /** True once the traced road graph was requested and turned out to be missing. */
  roadsMissing: boolean
}) {
  const { layers, immManifest } = props
  const imm = immManifest ? manifestLayers(immManifest) : []
  const immBases = imm.filter((l) => l.kind === 'base')
  const immOverlays = imm.filter((l) => l.kind === 'overlay')

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {TOGGLES.map((t) => (
          <Chip
            key={t.key}
            label={t.label}
            title={t.title}
            active={layers[t.key]}
            onClick={() => layerStore.patch({ [t.key]: !layers[t.key] })}
          />
        ))}
      </div>
      {props.roadsMissing && layers.tracedRoads && (
        <div className="text-xs text-ink-500">No road graph in this build.</div>
      )}
      {imm.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs text-ink-500">
            Improved Map Mod (Rustard) · local only
          </div>
          <div className="flex flex-wrap gap-1">
            {immBases.map((l) => (
              <Chip
                key={l.dir}
                label={l.label}
                active={layers.immBase === l.dir}
                onClick={() =>
                  layerStore.patch({
                    immBase: layers.immBase === l.dir ? null : l.dir,
                  })
                }
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {immOverlays.map((l) => (
              <Chip
                key={l.dir}
                label={l.label}
                active={layers.immOverlays.includes(l.dir)}
                onClick={() =>
                  layerStore.patch({
                    immOverlays: toggleOverlay(layers.immOverlays, l.dir),
                  })
                }
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
