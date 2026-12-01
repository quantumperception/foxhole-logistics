// The world map: flat orthographic deck.gl view. Client-only (needs WebGL).

import { useMemo, useRef, useState } from 'react'
import { DeckGL } from '@deck.gl/react'
import { OrthographicView } from '@deck.gl/core'
import {
  BitmapLayer,
  IconLayer,
  LineLayer,
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  TextLayer,
} from '@deck.gl/layers'
import type { DeckGLRef } from '@deck.gl/react'
import type { Layer, PickingInfo } from '@deck.gl/core'
import {
  GRID_CELL_UNITS,
  GRID_COLS,
  GRID_ROWS,
  REGION_H,
  REGION_W,
  hexSpan,
  regionAt,
  regionBounds,
  regionCenter,
  regionHexCorners,
  toWorld,
} from '#/shared/hex-layout'
import { immLayerDef } from '#/shared/imm'
import { REGIONS, regionsOutOfPlay } from '#/shared/regions'
import { assetUrl } from '../asset-url'
import { immImageUrl } from './map-assets'
import { MAX_ZOOM, MIN_ZOOM, mapView, useMapView } from './map-view'
import { labelScale, labelText } from './label-style'
import {
  BLOCKED_LAYER_ID,
  PINNED_LAYER_ID,
  ROUTE_STOPS_LAYER_ID,
  START_LAYER_ID,
} from './overlays'
import type { BlockedPointRecord } from '../data/user-data'
import type { MapBridge } from './map-bridges'
import { RAIL_LAYER_ID } from './map-rail'
import {
  ROUTE_LAYER_ID,
  ROUTE_LINE_LAYER_ID,
  ROUTE_VIAS_LAYER_ID,
  dragNeighbours,
  draggableLeg,
  droppedVias,
  viaInsertIndex,
} from './route-drag'
import type { RouteDrag, ViaHandle } from './route-drag'
import type { MapRailLink } from './map-rail'
import type { RouteStop } from './overlays'
import type { MapLayerSettings } from './layer-settings'
import type { RoadSegments } from './map-assets'
import type { ImmManifest } from '#/shared/imm'
import type { MapStructure } from '#/shared/map-model'
import type { PlanLeg } from '#/shared/planner/plan-run'
import type { PinnedSite } from '#/shared/pinned-site'
import type { StaticData } from '#/shared/snapshot-types'
import type { Polygon } from '#/shared/territory'
import type { TeamId } from '#/shared/warapi-types'

const VIEW = new OrthographicView({ id: 'world', flipY: true })

/** Smooth wheel zoom and a little glide after a drag; double-click and keys animate. */
const CONTROLLER = {
  dragRotate: false,
  scrollZoom: { smooth: true, speed: 0.01 },
  inertia: 300,
} as const

/** Town labels only appear once the user is zoomed in this far. */
const TOWN_LABEL_ZOOM = -1.6
/** Minor labels (localities) need more room still. */
const LOCALITY_LABEL_ZOOM = -0.6
/** Grid lines only make sense close up. */
const GRID_ZOOM = -0.5
/** Traced roads are noise on the overview. */
const ROADS_ZOOM = -2
/** Below this only bases are drawn, so the overview stays readable. */
const OVERVIEW_ZOOM = -3.3

/** The game's team colours (the icon atlas tints use the same values). */
const TEAM_RGB: Record<Exclude<TeamId, 'NONE'>, [number, number, number]> = {
  WARDENS: [0x24, 0x56, 0x82],
  COLONIALS: [0x51, 0x6c, 0x4b],
}

// Distinct from the cream roads of the art, so the traced graph can be checked against it.
const ROAD_TIER_RGBA: Record<number, [number, number, number, number]> = {
  1: [176, 112, 64, 230],
  2: [236, 154, 74, 230],
  3: [245, 245, 245, 235],
}

// Label sizes in px at zoom 0; `labelScale` grows them with zoom inside these bounds.
const REGION_LABEL = { size: 21, min: 14, max: 18 }
const TOWN_LABEL = { size: 17, min: 13, max: 22 }
const LOCALITY_LABEL = { size: 14, min: 12, max: 18 }
const GRID_LABEL_SIZE = 13

// Region names only show zoomed out, where `labelScale` puts them near 16 px.
const REGION_TEXT = labelText(16)
const TOWN_TEXT = labelText(TOWN_LABEL.size)
const LOCALITY_TEXT = labelText(LOCALITY_LABEL.size)
const GRID_TEXT = labelText(GRID_LABEL_SIZE)

// Structure icons are world-sized (`common` units), clamped to these pixel bounds.
const ICON_SIZE = 34
const ICON_SELECTED_SIZE = 46
const ICON_MIN_PX = 15
const ICON_MAX_PX = 44

/** Town names sit just above the town's icon, whose on-screen size follows the zoom. */
function townLabelOffset(zoom: number, labelPx: number): [number, number] {
  const iconPx = Math.min(
    Math.max(ICON_SIZE * 2 ** zoom, ICON_MIN_PX),
    ICON_MAX_PX,
  )
  return [0, -Math.round(iconPx / 2 + labelPx / 2 + 2)]
}

const BRIDGE_RGBA: [number, number, number, number] = [120, 200, 255, 255]
const BRIDGE_DOWN_RGBA: [number, number, number, number] = [235, 60, 50, 255]

interface BridgeSegment {
  bridge: MapBridge
  from: [number, number]
  to: [number, number]
}

interface TerritoryShape {
  polygon: Polygon
  team: TeamId | null
}

/** What the cursor is over, with its screen position inside the map. */
export type HoverInfo = { x: number; y: number } & (
  | { kind: 'structure'; structure: MapStructure }
  | { kind: 'pin'; site: PinnedSite }
  | { kind: 'stop'; stop: RouteStop }
  | { kind: 'block'; point: BlockedPointRecord }
  | { kind: 'bridge'; bridge: MapBridge }
  | { kind: 'rail'; link: MapRailLink }
  | { kind: 'start' }
  | { kind: 'leg'; leg: PlanLeg }
  | { kind: 'via'; handle: ViaHandle }
)

function hoverFor(info: PickingInfo): HoverInfo | null {
  const { x, y } = info
  const object: unknown = info.object
  if (!object) return null
  switch (info.layer?.id) {
    case 'structures':
      return { kind: 'structure', structure: object as MapStructure, x, y }
    case PINNED_LAYER_ID:
      return { kind: 'pin', site: object as PinnedSite, x, y }
    case ROUTE_STOPS_LAYER_ID:
      return { kind: 'stop', stop: object as RouteStop, x, y }
    case BLOCKED_LAYER_ID:
      return { kind: 'block', point: object as BlockedPointRecord, x, y }
    case START_LAYER_ID:
      return { kind: 'start', x, y }
    case RAIL_LAYER_ID:
      return { kind: 'rail', link: object as MapRailLink, x, y }
    case 'bridges':
      return { kind: 'bridge', bridge: (object as BridgeSegment).bridge, x, y }
    case ROUTE_LAYER_ID:
    case ROUTE_LINE_LAYER_ID:
      return draggableLeg(object as PlanLeg)
        ? { kind: 'leg', leg: object as PlanLeg, x, y }
        : null
    case ROUTE_VIAS_LAYER_ID:
      return { kind: 'via', handle: object as ViaHandle, x, y }
    default:
      return null
  }
}

export interface MapPoint {
  /** Screen position inside the map. */
  x: number
  y: number
  /** World position. */
  wx: number
  wy: number
  /** Right-click only: the structure key or pinned site id under the cursor. */
  siteId?: string | null
  /** Right-click only: the via point under the cursor. */
  via?: ViaHandle | null
  /** Right-click only: the draggable leg under the cursor. */
  leg?: PlanLeg | null
}

interface Props {
  structures: ReadonlyArray<MapStructure>
  staticData: StaticData | undefined
  staleRegions: ReadonlySet<string>
  selectedId: string | null
  onHover: (info: HoverInfo | null) => void
  /** Structure key, pinned site id, or null for empty map. */
  onSelect: (id: string | null) => void
  onContextMenu: (point: MapPoint) => void
  /** A left click on the map; return true to handle it instead of selecting. */
  onMapClick?: (point: MapPoint) => boolean
  /** A leg was dragged onto other roads; `vias` are all its via points, in order. */
  onRouteDrop?: (leg: PlanLeg, vias: Array<[number, number]>) => void
  /** Town cells and the team holding each (null: no control point found). */
  territory: ReadonlyArray<TerritoryShape>
  /** Every victory base, filtered or not: the circles mark towns, not icons. */
  victoryBases: ReadonlyArray<MapStructure>
  layers: MapLayerSettings
  immManifest: ImmManifest | null
  tracedRoads: RoadSegments | null
  /** Bridges with names and destroyed state; null until the road graph has loaded. */
  bridges: ReadonlyArray<MapBridge> | null
  /** Extra layers drawn around the structures (routes, pins). */
  underlayLayers?: ReadonlyArray<Layer>
  overlayLayers?: ReadonlyArray<Layer>
  /** Font for map labels (the UI font once it has loaded). */
  font: string
}

interface MapLabel {
  text: string
  position: [number, number]
}

interface GridLine {
  path: [[number, number], [number, number]]
}

/** Grid lines of every region, clipped to its hex. Static: built once. */
function buildGridLines(): Array<GridLine> {
  const out: Array<GridLine> = []
  for (const r of REGIONS) {
    for (let c = 0; c <= GRID_COLS; c++) {
      const x = (c * GRID_CELL_UNITS) / REGION_W
      const span = hexSpan('vertical', x)
      if (!span) continue
      const a = toWorld(r, x, span[0])
      const b = toWorld(r, x, span[1])
      out.push({
        path: [
          [a.x, a.y],
          [b.x, b.y],
        ],
      })
    }
    for (let row = 0; row <= GRID_ROWS; row++) {
      const y = (row * GRID_CELL_UNITS) / REGION_H
      const span = hexSpan('horizontal', y)
      if (!span) continue
      const a = toWorld(r, span[0], y)
      const b = toWorld(r, span[1], y)
      out.push({
        path: [
          [a.x, a.y],
          [b.x, b.y],
        ],
      })
    }
  }
  return out
}

/** Column letters along the top and row numbers down the left of one region's hex. */
function gridLabels(region: (typeof REGIONS)[number]): Array<MapLabel> {
  const out: Array<MapLabel> = []
  const cellX = GRID_CELL_UNITS / REGION_W
  const cellY = GRID_CELL_UNITS / REGION_H
  for (let c = 0; c < GRID_COLS; c++) {
    const x = (c + 0.5) * cellX
    const span = hexSpan('vertical', x)
    if (!span) continue
    const w = toWorld(region, x, span[0] + cellY * 0.3)
    out.push({ text: String.fromCharCode(65 + c), position: [w.x, w.y] })
  }
  for (let row = 0; row < GRID_ROWS; row++) {
    const y = (row + 0.5) * cellY
    const span = hexSpan('horizontal', y)
    if (!span) continue
    const w = toWorld(region, span[0] + cellX * 0.3, y)
    out.push({ text: String(row + 1), position: [w.x, w.y] })
  }
  return out
}

const GRID_LINES = buildGridLines()

const NO_REGIONS: ReadonlySet<string> = new Set()
/** Dark wash over a hex the current war does not use, on top of its greyed-out art. */
const OUT_OF_PLAY_FILL: [number, number, number, number] = [10, 12, 16, 165]

/** The leg being dragged, drawn from its neighbouring points to the cursor. */
function routeDragLayers(
  drag: RouteDrag | null,
  hover: [number, number] | null,
): Array<Layer> {
  const dot = (id: string, at: [number, number]) =>
    new ScatterplotLayer<[number, number]>({
      id,
      data: [at],
      getPosition: (p) => p,
      getRadius: 6,
      radiusUnits: 'pixels',
      stroked: true,
      getFillColor: [255, 255, 255, 255],
      getLineColor: [10, 12, 16, 255],
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
    })
  if (drag) {
    const [before, after] = dragNeighbours(drag)
    return [
      new PathLayer<Array<[number, number]>>({
        id: 'route-drag',
        data: [[before, drag.position, after]],
        getPath: (p) => p,
        getColor: [255, 255, 255, 200],
        getWidth: 3,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      dot('route-drag-point', drag.position),
    ]
  }
  // Where a grab would add a via point.
  return hover ? [dot('route-grab-point', hover)] : []
}

export default function WorldMap(props: Props) {
  const { staticData } = props
  // The map reads its own view, so pan and zoom frames re-render only this component.
  const viewState = useMapView()
  const FONT = props.font
  const [cursor, setCursor] = useState<'grab' | 'pointer'>('grab')
  const deckRef = useRef<DeckGLRef>(null)
  // The route under the cursor can be dragged, so the map must not pan from there.
  const [grabbable, setGrabbable] = useState(false)
  const [routeHover, setRouteHover] = useState<[number, number] | null>(null)
  const [drag, setDrag] = useState<RouteDrag | null>(null)

  const { layers: settings, immManifest } = props

  const immBase =
    settings.immBase && immManifest?.layers[settings.immBase]
      ? settings.immBase
      : null
  // Hexes the current war does not use are greyed out. Nothing is, until the War API's
  // map list has loaded.
  const outOfPlay = useMemo(
    () =>
      staticData
        ? regionsOutOfPlay(staticData.regions.map((r) => r.name))
        : NO_REGIONS,
    [staticData],
  )

  const regionLayers = useMemo(() => {
    const withImm = new Set(immBase ? immManifest!.layers[immBase] : [])
    return REGIONS.map((r) => {
      const [left, top, right, bottom] = regionBounds(r)
      return new BitmapLayer({
        // The id carries the source so switching base art swaps the texture.
        id: `region-${r.apiName}-${withImm.has(r.apiName) ? immBase : 'art'}`,
        image:
          immBase && withImm.has(r.apiName)
            ? immImageUrl(immBase, r.apiName)
            : assetUrl(`map/regions/${r.apiName}.webp`),
        // The view is y-down, so "bottom" is the larger y.
        bounds: [left, bottom, right, top],
        desaturate: outOfPlay.has(r.apiName) ? 1 : 0,
      })
    })
  }, [immBase, immManifest, outOfPlay])

  const immOverlayLayers = useMemo(() => {
    if (!immManifest) return []
    const out: Array<Layer> = []
    for (const dir of settings.immOverlays) {
      const regions = immManifest.layers[dir] as Array<string> | undefined
      if (!regions || immLayerDef(dir).kind !== 'overlay') continue
      for (const apiName of regions) {
        const r = REGIONS.find((def) => def.apiName === apiName)
        if (!r) continue
        const [left, top, right, bottom] = regionBounds(r)
        out.push(
          new BitmapLayer({
            id: `imm-${dir}-${apiName}`,
            image: immImageUrl(dir, apiName),
            bounds: [left, bottom, right, top],
          }),
        )
      }
    }
    return out
  }, [settings.immOverlays, immManifest])

  const outlineLayer = useMemo(
    () =>
      new PolygonLayer<(typeof REGIONS)[number]>({
        id: 'region-outlines',
        data: REGIONS as Array<(typeof REGIONS)[number]>,
        getPolygon: (r) => regionHexCorners(r),
        stroked: settings.hexBorders,
        filled: true,
        getFillColor: (r) =>
          outOfPlay.has(r.apiName)
            ? OUT_OF_PLAY_FILL
            : props.staleRegions.has(r.apiName)
              ? [120, 60, 20, 70]
              : [0, 0, 0, 0],
        getLineColor: [15, 18, 22, 255],
        getLineWidth: 3,
        lineWidthUnits: 'common',
        lineWidthMinPixels: 1,
        updateTriggers: { getFillColor: [props.staleRegions, outOfPlay] },
      }),
    [props.staleRegions, outOfPlay, settings.hexBorders],
  )

  const labels = useMemo(() => {
    const towns: Array<MapLabel> = []
    const localities: Array<MapLabel> = []
    for (const region of staticData?.regions ?? []) {
      for (const label of region.labels) {
        const w = toWorld(region, label.x, label.y)
        const entry: MapLabel = { text: label.text, position: [w.x, w.y] }
        if (label.major) towns.push(entry)
        else localities.push(entry)
      }
    }
    return { towns, localities }
  }, [staticData])

  const zoom = viewState.zoom
  const showTowns = zoom >= TOWN_LABEL_ZOOM
  const overview = zoom < OVERVIEW_ZOOM
  const textScale = labelScale(zoom)
  const townPx = Math.min(
    Math.max(TOWN_LABEL.size * textScale, TOWN_LABEL.min),
    TOWN_LABEL.max,
  )
  const townOffset = townLabelOffset(zoom, townPx)

  const iconData = useMemo(
    () =>
      overview
        ? props.structures.filter((s) => s.def.category === 'base')
        : (props.structures as Array<MapStructure>),
    [props.structures, overview],
  )

  // Grid letters and numbers follow the region under the centre of the view.
  const gridRegion =
    settings.grid && zoom >= GRID_ZOOM
      ? regionAt(REGIONS, { x: viewState.target[0], y: viewState.target[1] })
      : null
  const gridLabelData = useMemo(
    () => (gridRegion ? gridLabels(gridRegion) : []),
    [gridRegion],
  )

  const roads = props.tracedRoads
  // Binary attributes: each edge is (ax, ay, 0, bx, by, 0) as float32.
  const roadData = useMemo(() => {
    const value = roads?.positions ?? new Float32Array(0)
    return {
      length: roads?.length ?? 0,
      attributes: {
        getSourcePosition: { value, size: 3, stride: 24, offset: 0 },
        getTargetPosition: { value, size: 3, stride: 24, offset: 12 },
      },
    }
  }, [roads])

  const bridgeSegments = useMemo(
    () =>
      (props.bridges ?? []).flatMap((bridge) =>
        bridge.bridge.segments.map(([from, to]): BridgeSegment => ({
          bridge,
          from,
          to,
        })),
      ),
    [props.bridges],
  )

  const layers: Array<Layer> = [
    ...regionLayers,
    ...immOverlayLayers,
    new PolygonLayer<TerritoryShape>({
      id: 'territory',
      data: props.territory as Array<TerritoryShape>,
      visible: settings.territory || settings.territoryBorders,
      getPolygon: (c) => c.polygon,
      filled: settings.territory,
      stroked: settings.territoryBorders,
      getFillColor: (c) =>
        c.team && c.team !== 'NONE' ? [...TEAM_RGB[c.team], 70] : [0, 0, 0, 0],
      getLineColor: [10, 12, 16, 120],
      getLineWidth: 1,
      lineWidthUnits: 'pixels',
    }),
    new PathLayer<GridLine>({
      id: 'grid',
      data: GRID_LINES,
      visible: settings.grid && zoom >= GRID_ZOOM,
      getPath: (l) => l.path,
      getColor: [255, 255, 255, 60],
      getWidth: 1,
      widthUnits: 'pixels',
    }),
    new LineLayer({
      id: 'traced-roads',
      data: roadData,
      visible: !!roads && settings.tracedRoads && zoom >= ROADS_ZOOM,
      getColor: (_: unknown, { index }: { index: number }) =>
        ROAD_TIER_RGBA[roads?.tiers[index] ?? 2] ?? ROAD_TIER_RGBA[2],
      getWidth: 2,
      widthUnits: 'pixels',
      updateTriggers: { getColor: [roads] },
    }),
    new LineLayer<BridgeSegment>({
      id: 'bridges',
      data: bridgeSegments,
      visible: settings.bridges && zoom >= ROADS_ZOOM,
      getSourcePosition: (s) => s.from,
      getTargetPosition: (s) => s.to,
      getColor: (s) => (s.bridge.destroyed ? BRIDGE_DOWN_RGBA : BRIDGE_RGBA),
      // Wide enough to read over the art's own deck and to hover.
      getWidth: 12,
      widthUnits: 'common',
      widthMinPixels: 4,
      widthMaxPixels: 14,
      pickable: true,
    }),
    outlineLayer,
    ...(props.underlayLayers ?? []),
    new ScatterplotLayer<MapStructure>({
      id: 'victory-bases',
      data: props.victoryBases as Array<MapStructure>,
      visible: settings.victoryBases,
      getPosition: (s) => [s.wx, s.wy],
      getRadius: 30,
      radiusUnits: 'common',
      radiusMinPixels: 11,
      radiusMaxPixels: 34,
      stroked: true,
      getFillColor: (s) =>
        s.team === 'NONE' ? [160, 160, 160, 90] : [...TEAM_RGB[s.team], 120],
      getLineColor: [8, 8, 8, 200],
      getLineWidth: 1.5,
      lineWidthUnits: 'pixels',
    }),
    new IconLayer<MapStructure>({
      id: 'structures',
      data: iconData,
      visible: settings.structures,
      iconAtlas: assetUrl('map/icons/atlas.png'),
      iconMapping: assetUrl('map/icons/atlas.json'),
      getIcon: (s) => `${s.def.iconFile}:${s.team}`,
      getPosition: (s) => [s.wx, s.wy],
      // World-sized icons shrink as the user zooms out, which keeps the overview readable.
      sizeUnits: 'common',
      getSize: (s) =>
        s.key === props.selectedId ? ICON_SELECTED_SIZE : ICON_SIZE,
      // A floor high enough that icons stay recognisable on the overview.
      sizeMinPixels: ICON_MIN_PX,
      sizeMaxPixels: ICON_MAX_PX,
      pickable: true,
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
      getSize: REGION_LABEL.size,
      sizeScale: textScale,
      sizeMinPixels: REGION_LABEL.min,
      sizeMaxPixels: REGION_LABEL.max,
      getColor: (r) =>
        outOfPlay.has(r.apiName) ? [150, 150, 145, 150] : [235, 235, 225, 235],
      fontWeight: 700,
      ...REGION_TEXT,
      wordBreak: 'break-word',
      maxWidth: 12,
      updateTriggers: { getColor: [outOfPlay] },
    }),
    new TextLayer<MapLabel>({
      id: 'locality-names',
      data: labels.localities,
      visible: settings.localities && zoom >= LOCALITY_LABEL_ZOOM,
      getText: (t) => t.text,
      getPosition: (t) => t.position,
      characterSet: 'auto',
      fontFamily: FONT,
      getSize: LOCALITY_LABEL.size,
      sizeScale: textScale,
      sizeMinPixels: LOCALITY_LABEL.min,
      sizeMaxPixels: LOCALITY_LABEL.max,
      getColor: [230, 230, 220, 240],
      fontWeight: 600,
      ...LOCALITY_TEXT,
    }),
    new TextLayer<MapLabel>({
      id: 'town-names',
      data: labels.towns,
      visible: settings.townNames && showTowns,
      getText: (t) => t.text,
      getPosition: (t) => t.position,
      characterSet: 'auto',
      fontFamily: FONT,
      getSize: TOWN_LABEL.size,
      sizeScale: textScale,
      sizeMinPixels: TOWN_LABEL.min,
      sizeMaxPixels: TOWN_LABEL.max,
      getColor: [245, 245, 235, 255],
      fontWeight: 600,
      ...TOWN_TEXT,
      getPixelOffset: townOffset,
    }),
    new TextLayer<MapLabel>({
      id: 'grid-labels',
      data: gridLabelData,
      visible: gridLabelData.length > 0,
      getText: (t) => t.text,
      getPosition: (t) => t.position,
      characterSet: 'auto',
      fontFamily: FONT,
      getSize: GRID_LABEL_SIZE,
      getColor: [255, 255, 255, 170],
      fontWeight: 600,
      ...GRID_TEXT,
    }),
    ...(props.overlayLayers ?? []),
    ...routeDragLayers(drag, routeHover),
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
        // Same targets a left click selects: a structure icon or a pinned site.
        const picked = deckRef.current?.pickObject({
          x,
          y,
          layerIds: ['structures', PINNED_LAYER_ID],
        })
        const object = picked?.object as
          { key?: string; id?: string } | undefined
        const siteId =
          picked?.layer?.id === 'structures'
            ? (object?.key ?? null)
            : picked?.layer?.id === PINNED_LAYER_ID
              ? (object?.id ?? null)
              : null
        const onRoute = siteId
          ? null
          : deckRef.current?.pickObject({
              x,
              y,
              layerIds: [
                ROUTE_VIAS_LAYER_ID,
                ROUTE_LINE_LAYER_ID,
                ROUTE_LAYER_ID,
              ],
            })
        const via =
          onRoute?.layer?.id === ROUTE_VIAS_LAYER_ID
            ? (onRoute.object as ViaHandle)
            : null
        const routeLeg =
          via?.leg ??
          (onRoute?.layer?.id === ROUTE_LAYER_ID ||
          onRoute?.layer?.id === ROUTE_LINE_LAYER_ID
            ? (onRoute.object as PlanLeg)
            : null)
        const leg = routeLeg && draggableLeg(routeLeg) ? routeLeg : null
        props.onContextMenu({ x, y, wx, wy, siteId, via, leg })
      }}
    >
      <DeckGL
        ref={deckRef}
        views={VIEW}
        viewState={{ ...viewState, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM }}
        onViewStateChange={({ viewState: next }) => {
          const v = next as unknown as { target: Array<number>; zoom: number }
          mapView.set({ target: [v.target[0], v.target[1], 0], zoom: v.zoom })
        }}
        controller={{
          ...CONTROLLER,
          dragPan: !(grabbable && props.onRouteDrop) && !drag,
        }}
        layers={layers}
        onHover={(info) => {
          if (drag) return
          const hover = hoverFor(info)
          setCursor(hover ? 'pointer' : 'grab')
          setGrabbable(hover?.kind === 'leg' || hover?.kind === 'via')
          setRouteHover(
            hover?.kind === 'leg' && info.coordinate
              ? [info.coordinate[0], info.coordinate[1]]
              : null,
          )
          props.onHover(hover)
        }}
        onDragStart={(info) => {
          if (!props.onRouteDrop || !info.coordinate) return
          const hover = hoverFor(info)
          const at: [number, number] = [info.coordinate[0], info.coordinate[1]]
          if (hover?.kind === 'via') {
            const { leg, index } = hover.handle
            setDrag({ leg, moving: index, insertAt: index, position: at })
          } else if (hover?.kind === 'leg') {
            const { leg } = hover
            const insertAt = viaInsertIndex(leg.path, leg.vias ?? [], at)
            setDrag({ leg, moving: null, insertAt, position: at })
          } else {
            return
          }
          setRouteHover(null)
          props.onHover(null)
        }}
        onDrag={(info) => {
          if (!drag || !info.coordinate) return
          setDrag({
            ...drag,
            position: [info.coordinate[0], info.coordinate[1]],
          })
        }}
        onDragEnd={(info) => {
          if (!drag) return
          const at: [number, number] = info.coordinate
            ? [info.coordinate[0], info.coordinate[1]]
            : drag.position
          setDrag(null)
          setGrabbable(false)
          props.onRouteDrop?.(drag.leg, droppedVias({ ...drag, position: at }))
        }}
        getCursor={({ isDragging }) =>
          isDragging || drag ? 'grabbing' : cursor
        }
        onClick={(info, event) => {
          if ((event as { rightButton?: boolean }).rightButton) return
          const [wx, wy] = info.coordinate ?? [NaN, NaN]
          if (
            props.onMapClick &&
            Number.isFinite(wx) &&
            props.onMapClick({ x: info.x, y: info.y, wx, wy })
          ) {
            return
          }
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
