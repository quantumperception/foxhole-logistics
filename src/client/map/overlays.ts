// Map layers for everything that is not War API data: the planned route, pinned sites,
// blocked points, the start point and stockpile markers. Rail links are in rail-layers.ts.

import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import type { Layer } from '@deck.gl/core'
import { labelText } from './label-style'
import {
  ROUTE_LAYER_ID,
  ROUTE_LINE_LAYER_ID,
  ROUTE_VIAS_LAYER_ID,
  draggableLeg,
} from './route-drag'
import type { ViaHandle } from './route-drag'
import type { BlockedPointRecord } from '../data/user-data'
import type { PinnedSite } from '#/shared/pinned-site'
import type { LogiPlan, PlanLeg } from '#/shared/planner/plan-run'

const PORT_TEXT = labelText(12)
const PINNED_TEXT = labelText(14)

/** Ids of the overlay layers that show a hover card. */
export const PINNED_LAYER_ID = 'pinned-sites'
export const ROUTE_STOPS_LAYER_ID = 'route-stops'
export const BLOCKED_LAYER_ID = 'blocked-points'
export const START_LAYER_ID = 'start-point'

export interface RouteStop {
  position: [number, number]
  label: string
  done: boolean
  /** Indexes into the plan's steps of every step at this stop. */
  steps: Array<number>
}

/** A port the plan's ships load or unload at. */
interface Port {
  position: [number, number]
  label: string
}

export function underlays(args: {
  stockpileSites: ReadonlyArray<{ wx: number; wy: number; aging: boolean }>
}): Array<Layer> {
  return [
    new ScatterplotLayer<{ wx: number; wy: number; aging: boolean }>({
      id: 'stockpile-halos',
      data: args.stockpileSites as Array<{
        wx: number
        wy: number
        aging: boolean
      }>,
      getPosition: (s) => [s.wx, s.wy],
      getRadius: 26,
      radiusUnits: 'common',
      radiusMinPixels: 7,
      radiusMaxPixels: 30,
      stroked: true,
      filled: true,
      getFillColor: (s) => (s.aging ? [250, 204, 21, 50] : [250, 204, 21, 90]),
      getLineColor: [250, 204, 21, 230],
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
    }),
  ]
}

export function overlays(args: {
  plan: LogiPlan | null
  done: ReadonlySet<string>
  highlightStep: number | null
  pinnedSites: ReadonlyArray<PinnedSite>
  blockedPoints: ReadonlyArray<BlockedPointRecord>
  blockedRadius: number
  start: { wx: number; wy: number } | null
  selectedId: string | null
  font: string
  /** Legs can be dragged onto other roads: the route is pickable and via points show. */
  editable?: boolean
}): Array<Layer> {
  const FONT = args.font
  const layers: Array<Layer> = []

  if (args.blockedPoints.length > 0) {
    layers.push(
      new ScatterplotLayer<BlockedPointRecord>({
        id: BLOCKED_LAYER_ID,
        data: args.blockedPoints as Array<BlockedPointRecord>,
        pickable: true,
        getPosition: (b) => [b.wx, b.wy],
        getRadius: args.blockedRadius,
        radiusUnits: 'common',
        radiusMinPixels: 5,
        stroked: true,
        getFillColor: [239, 68, 68, 90],
        getLineColor: [239, 68, 68, 255],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
      }),
    )
  }

  if (args.plan && args.plan.legs.length > 0) {
    const { plan } = args
    layers.push(
      // Both the casing and the line are grabbed: the line would hide the casing.
      new PathLayer<PlanLeg>({
        id: ROUTE_LAYER_ID,
        data: plan.legs,
        pickable: args.editable === true,
        getPath: (l) => l.path,
        getColor: [10, 12, 16, 230],
        getWidth: 9,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<PlanLeg>({
        id: ROUTE_LINE_LAYER_ID,
        data: plan.legs,
        pickable: args.editable === true,
        getPath: (l) => l.path,
        // Straight-line guesses are drawn orange so they are not mistaken for roads.
        getColor: (l) =>
          l.toStep === args.highlightStep
            ? [255, 255, 255, 255]
            : l.approximate
              ? [251, 146, 60, 255]
              : [56, 189, 248, 255],
        getWidth: (l) => (l.toStep === args.highlightStep ? 6 : 4),
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        updateTriggers: {
          getColor: [args.highlightStep],
          getWidth: [args.highlightStep],
        },
      }),
    )
    // Sailed stretches are drawn over the route in teal, so ships read differently from trucks.
    const sailed = plan.legs.flatMap((l) =>
      (l.segments ?? [])
        .filter((s) => s.mode === 'sea')
        .map((s) => ({
          path: s.path,
          toStep: l.toStep,
          enemyCoast: l.sea?.enemyCoast === true,
        })),
    )
    const ports = new Map<string, Port>()
    for (const l of plan.legs) {
      const sea = l.segments?.find((s) => s.mode === 'sea')
      if (!sea || !l.sea) continue
      const ends: Array<[[number, number], string]> = [
        [sea.path[0], l.sea.fromPort],
        [sea.path[sea.path.length - 1], l.sea.toPort],
      ]
      for (const [position, label] of ends) {
        ports.set(label, { position, label })
      }
    }
    if (sailed.length > 0) {
      // Sea legs that pass enemy-held coast get a wide amber edge under the teal line.
      const risky = sailed.filter((s) => s.enemyCoast)
      if (risky.length > 0) {
        layers.push(
          new PathLayer<(typeof risky)[number]>({
            id: 'route-sea-danger',
            data: risky,
            getPath: (s) => s.path,
            getColor: [245, 158, 11, 220],
            getWidth: 10,
            widthUnits: 'pixels',
            capRounded: true,
            jointRounded: true,
          }),
        )
      }
      layers.push(
        new PathLayer<{ path: Array<[number, number]>; toStep: number }>({
          id: 'route-sea',
          data: sailed,
          getPath: (s) => s.path,
          getColor: (s) =>
            s.toStep === args.highlightStep
              ? [255, 255, 255, 255]
              : [45, 212, 191, 255],
          getWidth: 4,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          updateTriggers: { getColor: [args.highlightStep] },
        }),
        new ScatterplotLayer<Port>({
          id: 'route-ports',
          data: [...ports.values()],
          getPosition: (p) => p.position,
          getRadius: 9,
          radiusUnits: 'pixels',
          stroked: true,
          filled: true,
          getFillColor: [10, 12, 16, 200],
          getLineColor: [45, 212, 191, 255],
          getLineWidth: 3,
          lineWidthUnits: 'pixels',
        }),
        new TextLayer<Port>({
          id: 'route-port-names',
          data: [...ports.values()],
          getPosition: (p) => p.position,
          getText: (p) => p.label,
          characterSet: 'auto',
          fontFamily: FONT,
          fontWeight: 600,
          getSize: 12,
          getColor: [153, 246, 228, 255],
          ...PORT_TEXT,
          // Above the ring, clear of a route stop marker on the same spot.
          getPixelOffset: [0, -24],
        }),
      )
    }
    // Train stretches are drawn over the route in orange; estimates (straight links) paler.
    const railed = plan.legs.flatMap((l) =>
      (l.segments ?? [])
        .filter((s) => s.mode === 'rail')
        .map((s) => ({
          path: s.path,
          toStep: l.toStep,
          approximate: l.rail?.approximate === true,
        })),
    )
    if (railed.length > 0) {
      layers.push(
        new PathLayer<(typeof railed)[number]>({
          id: 'route-rail',
          data: railed,
          getPath: (s) => s.path,
          getColor: (s) =>
            s.toStep === args.highlightStep
              ? [255, 255, 255, 255]
              : s.approximate
                ? [251, 146, 60, 170]
                : [251, 146, 60, 255],
          getWidth: 4,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          updateTriggers: { getColor: [args.highlightStep] },
        }),
      )
    }
    // Points the user dragged legs through: drag one to move it, right-click to remove it.
    const handles: Array<ViaHandle> = args.editable
      ? plan.legs.filter(draggableLeg).flatMap((leg) =>
          (leg.vias ?? []).map((position, index) => ({
            leg,
            index,
            position,
          })),
        )
      : []
    if (handles.length > 0) {
      layers.push(
        new ScatterplotLayer<ViaHandle>({
          id: ROUTE_VIAS_LAYER_ID,
          data: handles,
          pickable: true,
          getPosition: (h) => h.position,
          getRadius: 6,
          radiusUnits: 'pixels',
          stroked: true,
          getFillColor: [255, 255, 255, 255],
          getLineColor: [10, 12, 16, 255],
          getLineWidth: 2,
          lineWidthUnits: 'pixels',
        }),
      )
    }
    // Several steps can share a site; one marker lists all their numbers.
    const stops = new Map<string, RouteStop>()
    plan.steps.forEach((s, i) => {
      if (s.wx === null || s.wy === null) return
      const key = `${s.wx.toFixed(1)},${s.wy.toFixed(1)}`
      const existing = stops.get(key)
      if (existing) {
        existing.steps.push(i)
        existing.done = existing.done && args.done.has(s.taskId)
      } else {
        stops.set(key, {
          position: [s.wx, s.wy],
          label: '',
          steps: [i],
          done: args.done.has(s.taskId),
        })
      }
    })
    const stopList = [...stops.values()].map((s) => ({
      ...s,
      label: s.steps.map((n) => n + 1).join(','),
    }))
    layers.push(
      new ScatterplotLayer<RouteStop>({
        id: ROUTE_STOPS_LAYER_ID,
        data: stopList,
        pickable: true,
        getPosition: (s) => s.position,
        getRadius: 11,
        radiusUnits: 'pixels',
        stroked: true,
        getFillColor: (s) =>
          s.done ? [34, 197, 94, 255] : [14, 116, 144, 255],
        getLineColor: [255, 255, 255, 255],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
        updateTriggers: { getFillColor: [args.done] },
      }),
      new TextLayer<RouteStop>({
        id: 'route-stop-numbers',
        data: stopList,
        getPosition: (s) => s.position,
        getText: (s) => s.label,
        fontFamily: FONT,
        fontWeight: 700,
        getSize: 11,
        getColor: [255, 255, 255, 255],
      }),
    )
  }

  if (args.start) {
    layers.push(
      new ScatterplotLayer<{ wx: number; wy: number }>({
        id: START_LAYER_ID,
        data: [args.start],
        pickable: true,
        getPosition: (s) => [s.wx, s.wy],
        getRadius: 8,
        radiusUnits: 'pixels',
        stroked: true,
        getFillColor: [244, 114, 182, 255],
        getLineColor: [255, 255, 255, 255],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
      }),
    )
  }

  if (args.pinnedSites.length > 0) {
    layers.push(
      new ScatterplotLayer<PinnedSite>({
        id: PINNED_LAYER_ID,
        data: args.pinnedSites as Array<PinnedSite>,
        getPosition: (p) => [p.wx, p.wy],
        getRadius: (p) => (p.id === args.selectedId ? 11 : 8),
        radiusUnits: 'pixels',
        stroked: true,
        pickable: true,
        getFillColor: (p) =>
          p.kind === 'facility' ? [168, 85, 247, 255] : [245, 158, 11, 255],
        getLineColor: [255, 255, 255, 255],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
        updateTriggers: { getRadius: [args.selectedId] },
      }),
      new TextLayer<PinnedSite>({
        id: 'pinned-site-names',
        data: args.pinnedSites as Array<PinnedSite>,
        getPosition: (p) => [p.wx, p.wy],
        getText: (p) => p.name,
        characterSet: 'auto',
        fontFamily: FONT,
        fontWeight: 600,
        getSize: 14,
        getColor: [255, 255, 255, 255],
        ...PINNED_TEXT,
        getPixelOffset: [0, 18],
      }),
    )
  }
  return layers
}
