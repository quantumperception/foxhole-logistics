// Map layers for everything that is not War API data: the planned route, pinned sites,
// blocked points, the start point and stockpile markers.

import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { PINNED_LAYER_ID } from './WorldMap'
import type { Layer } from '@deck.gl/core'
import type { BlockedPointRecord } from '../data/user-data'
import type { PinnedSite } from '#/shared/pinned-site'
import type { LogiPlan, PlanLeg } from '#/shared/planner/plan-run'

const FONT = 'system-ui, Segoe UI, sans-serif'

interface Stop {
  position: [number, number]
  label: string
  done: boolean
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
}): Array<Layer> {
  const layers: Array<Layer> = []

  if (args.blockedPoints.length > 0) {
    layers.push(
      new ScatterplotLayer<BlockedPointRecord>({
        id: 'blocked-points',
        data: args.blockedPoints as Array<BlockedPointRecord>,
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
      new PathLayer<PlanLeg>({
        id: 'route-casing',
        data: plan.legs,
        getPath: (l) => l.path,
        getColor: [10, 12, 16, 230],
        getWidth: 9,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<PlanLeg>({
        id: 'route',
        data: plan.legs,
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
        .map((s) => ({ path: s.path, toStep: l.toStep })),
    )
    if (sailed.length > 0) {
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
      )
    }
    // Several steps can share a site; one marker lists all their numbers.
    const stops = new Map<string, Stop & { numbers: Array<number> }>()
    plan.steps.forEach((s, i) => {
      if (s.wx === null || s.wy === null) return
      const key = `${s.wx.toFixed(1)},${s.wy.toFixed(1)}`
      const existing = stops.get(key)
      if (existing) {
        existing.numbers.push(i + 1)
        existing.done = existing.done && args.done.has(s.taskId)
      } else {
        stops.set(key, {
          position: [s.wx, s.wy],
          label: '',
          numbers: [i + 1],
          done: args.done.has(s.taskId),
        })
      }
    })
    const stopList = [...stops.values()].map((s) => ({
      ...s,
      label: s.numbers.join(','),
    }))
    layers.push(
      new ScatterplotLayer<Stop>({
        id: 'route-stops',
        data: stopList,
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
      new TextLayer<Stop>({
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
        id: 'start-point',
        data: [args.start],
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
        getSize: 12,
        getColor: [255, 255, 255, 255],
        fontSettings: { sdf: true },
        outlineWidth: 4,
        outlineColor: [0, 0, 0, 230],
        getPixelOffset: [0, 18],
      }),
    )
  }
  return layers
}
