// The world map: flat orthographic deck.gl view. Client-only (needs WebGL).

import { useMemo, useRef, useState } from 'react'
import { DeckGL } from '@deck.gl/react'
import { OrthographicView } from '@deck.gl/core'
import {
  BitmapLayer,
  IconLayer,
  PolygonLayer,
  TextLayer,
} from '@deck.gl/layers'
import type { DeckGLRef } from '@deck.gl/react'
import type { Layer, PickingInfo } from '@deck.gl/core'
import {
  regionBounds,
  regionCenter,
  regionHexCorners,
  toWorld,
} from '#/shared/hex-layout'
import { REGIONS } from '#/shared/regions'
import { assetUrl } from '../asset-url'
import type { MapStructure } from '#/shared/map-model'
import type { StaticData } from '#/shared/snapshot-types'

export interface MapViewState {
  target: [number, number, number]
  zoom: number
}

export const INITIAL_VIEW: MapViewState = { target: [0, 0, 0], zoom: -3 }

const VIEW = new OrthographicView({ id: 'world', flipY: true })

const MIN_ZOOM = -4
const MAX_ZOOM = 2.5

/** Town labels only appear once the user is zoomed in this far. */
const TOWN_LABEL_ZOOM = -1.6

/** Id of the overlay layer whose objects are selectable pinned sites. */
export const PINNED_LAYER_ID = 'pinned-sites'

export interface HoverInfo {
  structure: MapStructure
  x: number
  y: number
}

export interface MapPoint {
  /** Screen position inside the map. */
  x: number
  y: number
  /** World position. */
  wx: number
  wy: number
}

interface Props {
  structures: ReadonlyArray<MapStructure>
  staticData: StaticData | undefined
  staleRegions: ReadonlySet<string>
  selectedId: string | null
  viewState: MapViewState
  onViewStateChange: (v: MapViewState) => void
  onHover: (info: HoverInfo | null) => void
  /** Structure key, pinned site id, or null for empty map. */
  onSelect: (id: string | null) => void
  onContextMenu: (point: MapPoint) => void
  /** Extra layers drawn around the structures (routes, pins). */
  underlayLayers?: ReadonlyArray<Layer>
  overlayLayers?: ReadonlyArray<Layer>
}

interface TownLabel {
  text: string
  position: [number, number]
}

const FONT = 'system-ui, Segoe UI, sans-serif'

export default function WorldMap(props: Props) {
  const { viewState, staticData } = props
  const [cursor, setCursor] = useState<'grab' | 'pointer'>('grab')
  const deckRef = useRef<DeckGLRef>(null)

  const regionLayers = useMemo(
    () =>
      REGIONS.map((r) => {
        const [left, top, right, bottom] = regionBounds(r)
        return new BitmapLayer({
          id: `region-${r.apiName}`,
          image: assetUrl(`map/regions/${r.apiName}.webp`),
          // The view is y-down, so "bottom" is the larger y.
          bounds: [left, bottom, right, top],
        })
      }),
    [],
  )

  const outlineLayer = useMemo(
    () =>
      new PolygonLayer<(typeof REGIONS)[number]>({
        id: 'region-outlines',
        data: REGIONS as Array<(typeof REGIONS)[number]>,
        getPolygon: (r) => regionHexCorners(r),
        stroked: true,
        filled: true,
        getFillColor: (r) =>
          props.staleRegions.has(r.apiName) ? [120, 60, 20, 70] : [0, 0, 0, 0],
        getLineColor: [15, 18, 22, 255],
        getLineWidth: 3,
        lineWidthUnits: 'common',
        lineWidthMinPixels: 1,
        updateTriggers: { getFillColor: [props.staleRegions] },
      }),
    [props.staleRegions],
  )

  const townLabels = useMemo<Array<TownLabel>>(() => {
    if (!staticData) return []
    const out: Array<TownLabel> = []
    for (const region of staticData.regions) {
      for (const label of region.labels) {
        if (!label.major) continue
        const w = toWorld(region, label.x, label.y)
        out.push({ text: label.text, position: [w.x, w.y] })
      }
    }
    return out
  }, [staticData])

  const showTowns = viewState.zoom >= TOWN_LABEL_ZOOM

  const layers: Array<Layer> = [
    ...regionLayers,
    outlineLayer,
    ...(props.underlayLayers ?? []),
    new IconLayer<MapStructure>({
      id: 'structures',
      data: props.structures as Array<MapStructure>,
      iconAtlas: assetUrl('map/icons/atlas.png'),
      iconMapping: assetUrl('map/icons/atlas.json'),
      getIcon: (s) => `${s.def.iconFile}:${s.team}`,
      getPosition: (s) => [s.wx, s.wy],
      // World-sized icons shrink as the user zooms out, which keeps the overview readable.
      sizeUnits: 'common',
      getSize: (s) => (s.key === props.selectedId ? 46 : 34),
      sizeMinPixels: 9,
      sizeMaxPixels: 44,
      pickable: true,
      onHover: (info: PickingInfo<MapStructure>) => {
        setCursor(info.object ? 'pointer' : 'grab')
        props.onHover(
          info.object ? { structure: info.object, x: info.x, y: info.y } : null,
        )
      },
      updateTriggers: { getSize: [props.selectedId] },
    }),
    new TextLayer<(typeof REGIONS)[number]>({
      id: 'region-names',
      data: REGIONS as Array<(typeof REGIONS)[number]>,
      visible: !showTowns,
      getText: (r) => r.displayName,
      getPosition: (r) => {
        const c = regionCenter(r)
        return [c.x, c.y]
      },
      characterSet: 'auto',
      fontFamily: FONT,
      getSize: 13,
      getColor: [235, 235, 225, 235],
      fontWeight: 700,
      fontSettings: { sdf: true },
      outlineWidth: 4,
      outlineColor: [0, 0, 0, 220],
      wordBreak: 'break-word',
      maxWidth: 12,
    }),
    new TextLayer<TownLabel>({
      id: 'town-names',
      data: townLabels,
      visible: showTowns,
      getText: (t) => t.text,
      getPosition: (t) => t.position,
      characterSet: 'auto',
      fontFamily: FONT,
      getSize: 12,
      getColor: [245, 245, 235, 255],
      fontWeight: 600,
      fontSettings: { sdf: true },
      outlineWidth: 4,
      outlineColor: [0, 0, 0, 230],
      getPixelOffset: [0, -22],
    }),
    ...(props.overlayLayers ?? []),
  ]

  return (
    <div
      className="absolute inset-0"
      onContextMenu={(e) => {
        // Right-click opens the app's own menu (start point, pin, block).
        e.preventDefault()
        const viewport = deckRef.current?.deck?.getViewports()[0]
        if (!viewport) return
        const rect = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - rect.left
        const y = e.clientY - rect.top
        const [wx, wy] = viewport.unproject([x, y])
        props.onContextMenu({ x, y, wx, wy })
      }}
    >
      <DeckGL
        ref={deckRef}
        views={VIEW}
        viewState={{ ...viewState, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM }}
        onViewStateChange={({ viewState: next }) => {
          const v = next as unknown as { target: Array<number>; zoom: number }
          props.onViewStateChange({
            target: [v.target[0], v.target[1], 0],
            zoom: v.zoom,
          })
        }}
        controller={{ dragRotate: false }}
        layers={layers}
        getCursor={({ isDragging }) => (isDragging ? 'grabbing' : cursor)}
        onClick={(info, event) => {
          if ((event as { rightButton?: boolean }).rightButton) return
          const object = info.object as
            { key?: string; id?: string } | undefined
          if (info.layer?.id === 'structures' && object?.key) {
            props.onSelect(object.key)
          } else if (info.layer?.id === PINNED_LAYER_ID && object?.id) {
            props.onSelect(object.id)
          } else {
            props.onSelect(null)
          }
        }}
        style={{ background: '#11161b' }}
      />
    </div>
  )
}
