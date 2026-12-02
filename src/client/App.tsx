// Client-only application shell: map, side panel, dialogs.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CircleHelp,
  Construction,
  Crosshair,
  Flag,
  GitBranch,
  Info,
  MapPin,
  MessageSquare,
  OctagonX,
  PackageCheck,
  Spline,
  TrainFront,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react'
import { snapshotQuery, staticQuery } from './data/queries'
import { useWorkingShard } from './data/working-shard'
import {
  blockedPointRepo,
  exportBackup,
  importBackup,
  newId,
  pinnedSiteRepo,
  railLinkRepo,
  runRepo,
  stockpileRepo,
  useRepository,
} from './data/user-data'
import { HoverHint, MapMenu, MapTooltip } from './hover/MapTooltip'
import { track } from './analytics'
import {
  BlockCard,
  BridgeCard,
  PinCard,
  RailCard,
  StartCard,
  StopCard,
  LegCard,
  ViaCard,
} from './hover/OverlayCards'
import { StructureInfo } from './hover/StructureInfo'
import {
  ActionSlotProvider,
  SidebarActions,
  actionBarClass,
} from './layout/ActionBar'
import { CreditsDialog, MapAttribution } from './layout/Credits'
import { SidebarResizer } from './layout/SidebarResizer'
import { WarStrip } from './layout/WarStrip'
import { MapControls } from './map/MapControls'
import { useMapLayers } from './map/layer-settings'
import { mapView, useZoomAtLeast } from './map/map-view'
import { immManifestQuery, tracedRoadsQuery } from './map/map-assets'
import { mapBridges, worldLabels } from './map/map-bridges'
import {
  mapRailLinks,
  nearestRailLink,
  pointOnDrawnTrack,
  railLayers,
} from './map/map-rail'
import type { RailDraft } from './map/map-rail'
import { overlays, underlays } from './map/overlays'
import WorldMap from './map/WorldMap'
import { replaceVias } from './map/route-drag'
import { FeedbackDialog, ISSUES_URL } from './onboarding/FeedbackDialog'
import {
  TOUR_VERSION,
  onboardingStore,
  useOnboarding,
} from './onboarding/onboarding'
import { TOUR_STEPS, Tour } from './onboarding/Tour'
import { PinSiteDialog } from './pinned/PinSiteDialog'
import { RailImportDialog } from './rail/RailImportDialog'
import { PlannerPanel } from './planner/PlannerPanel'
import { unsavedRunStore } from './planner/planner-draft'
import { requestPlan } from './planner/planner-client'
import { factionFor, settingsStore, useSettings } from './settings'
import { ImportDialog } from './stockpile/ImportDialog'
import { Button, Dialog, GithubIcon, Notice, SectionTitle } from './ui'
import { clampSidebarWidth, useUiPref } from './ui-prefs'
import {
  parseHidden,
  serializeHidden,
  useHiddenParam,
  useRunParam,
  useSelectedParam,
  useSetPageSearch,
  useShardParam,
  useTab,
} from './url-state'
import type { SavedRun } from './data/user-data'
import type { FilterState } from './filters/FilterPanel'
import type { HoverInfo, MapPoint } from './map/WorldMap'
import type { RunCore } from './planner/PlannerPanel'
import type { Tab } from './url-state'
import { FLAG_VICTORY_BASE } from '#/shared/flags'
import { gridRef, regionAt, toRegion } from '#/shared/hex-layout'
import { applyFilter, flattenSnapshot } from '#/shared/map-model'
import { REGIONS } from '#/shared/regions'
import { DEFAULT_SHARD, shardById } from '#/shared/live/shards'
import type { ShardId } from '#/shared/live/shards'
import {
  buildTerritory,
  territoryKey,
  territoryTeams,
} from '#/shared/territory'
import { crateCapacity, goalSupplies } from '#/shared/planner/requirements'
import {
  BRIDGE_MATCH_UNITS,
  bridgeName,
  nearestBridge,
} from '#/shared/planner/bridges'
import { buildRailGraph } from '#/shared/planner/rail-graph'
import { shortestPaths } from '#/shared/planner/road-graph'
import { pickTrain } from '#/shared/planner/trains'
import { isStationEnd, railStations } from '#/shared/rail'
import { exportRailNetwork, looksLikeRailNetwork } from '#/shared/rail-exchange'
import type { RailMergePlan } from '#/shared/rail-exchange'
import type { RailEnd, RailLink } from '#/shared/rail'
import {
  formatAge,
  freshness,
  pickupSources,
  reconcile,
} from '#/shared/stockpile/lifecycle'
import { parseStockpileExport } from '#/shared/stockpile/csv-parser'
import { victoryTowns } from '#/shared/war-status'
import { buildItemIndex } from '#/shared/stockpile/resolve'
import type { MapStructure } from '#/shared/map-model'
import type { PinnedSite } from '#/shared/pinned-site'
import type { RegionSnapshot } from '#/shared/snapshot-types'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import { START_ID } from '#/shared/planner/plan-run'
import type { PlanLeg, PlanSite } from '#/shared/planner/plan-run'
import type { RouteVia } from '#/shared/planner/router'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { PickupSource } from '#/shared/planner/requirements'
import type { Reconciled } from '#/shared/stockpile/lifecycle'
import type { ItemNameRow } from '#/shared/stockpile/types'

/** World-unit radius a blocked point removes from the road network (~65 m). */
const BLOCK_RADIUS = 30
/** BLOCK_RADIUS in metres, for the UI. */
const BLOCK_RADIUS_METRES = 65
/** Bridges are drawn from this zoom in, like the traced roads. */
const BRIDGES_ZOOM = -2
/** How close (world units, ~55 m) a click must be to a station or track to use it. */
const RAIL_SNAP_UNITS = 26
/** Black Bolt speed for hover estimates before the recipe data has loaded. */
const TRAIN_SPEED_FALLBACK = 8

const MAP_FONT_FALLBACK = 'system-ui, Segoe UI, sans-serif'
const MAP_FONT = `'Barlow Condensed', ${MAP_FONT_FALLBACK}`
const ON_HAND = '__onhand'

function useLazy<T>(loader: () => Promise<T>): T | null {
  const [value, setValue] = useState<T | null>(null)
  const loaderRef = useRef(loader)
  useEffect(() => {
    let alive = true
    void loaderRef.current().then((v) => {
      if (alive) setValue(v)
    })
    return () => {
      alive = false
    }
  }, [])
  return value
}

const structureLabel = (s: MapStructure) =>
  `${s.def.name}, ${s.locality ?? s.town ?? s.regionDisplayName}`

function StockpileCard(props: {
  entry: Reconciled
  now: number
  freshHours: number
  maxHours: number
  compact?: boolean
  onDelete?: () => void
}) {
  const { stockpile: sp, state } = props.entry
  const age = freshness(
    sp.importedAt,
    props.now,
    props.freshHours,
    props.maxHours,
  )
  const shown = props.compact ? sp.items.slice(0, 5) : sp.items
  return (
    <div className="rounded border border-yellow-500/30 bg-yellow-950/20 p-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="font-medium text-yellow-100">
            {sp.name || 'Stockpile'}
          </span>{' '}
          <span className={age === 'fresh' ? 'text-ink-400' : 'text-amber-300'}>
            · imported {formatAge(sp.importedAt, props.now)}
            {age === 'expired' ? ' (too old for planning)' : ''}
          </span>
        </div>
        {props.onDelete && (
          <button
            type="button"
            className="text-ink-500 hover:text-red-300"
            aria-label="Delete stockpile"
            onClick={props.onDelete}
          >
            ✕
          </button>
        )}
      </div>
      {state === 'invalidated' && (
        <div className="text-red-300">
          The structure changed hands since this was imported.
        </div>
      )}
      {state === 'missing' && (
        <div className="text-amber-300">
          Its site is not on the map right now.
        </div>
      )}
      <ul
        className={`mt-1 text-ink-200 ${state === 'invalidated' ? 'line-through opacity-60' : ''}`}
      >
        {shown.map((i) => (
          <li
            key={`${i.name}-${i.crated}`}
            className="flex justify-between gap-2"
          >
            <span className="truncate">{i.name}</span>
            <span className="shrink-0 tabular-nums text-ink-400">
              {i.quantity.toLocaleString('en-US')}
              {i.crated ? ' cr' : ''}
            </span>
          </li>
        ))}
      </ul>
      {shown.length < sp.items.length && (
        <div className="text-ink-500">
          +{sp.items.length - shown.length} more item types
        </div>
      )}
    </div>
  )
}

/** A shard in the link becomes the remembered shard (ADR 0008). */
function useShardFromLink() {
  const shardParam = useShardParam()
  // Before the first render reads settings, so the working-shard probe never starts.
  useState(() => {
    const current = settingsStore.get()
    if (shardParam && (shardParam !== current.shard || !current.shardPicked)) {
      settingsStore.patch({ shard: shardParam, shardPicked: true })
    }
    return null
  })
  return shardParam
}

/** The run to open on load: the linked saved run, else this tab's unsaved one. */
function initialRun(runParam: string | null): SavedRun | null {
  const shard = settingsStore.get().shard
  if (runParam) {
    const saved = runRepo.snapshot().find((r) => r.id === runParam)
    return saved && saved.shard === shard ? saved : null
  }
  const held = unsavedRunStore.get()
  return held && held.shard === shard ? held : null
}

export default function App() {
  const shardParam = useShardFromLink()
  const settings = useSettings()
  const shardReady = useWorkingShard(settings)
  const snapshot = useQuery({
    ...snapshotQuery(settings.shard),
    enabled: shardReady,
  })
  const statics = useQuery({
    ...staticQuery(settings.shard),
    enabled: shardReady,
  })
  const mapLayers = useMapLayers()
  const immManifest = useQuery(immManifestQuery).data ?? null
  const recipeData = useLazy(() =>
    import('#/shared/data/recipes.json').then(
      (m) => m.default as unknown as RecipeData,
    ),
  )
  const itemNames = useLazy(() =>
    import('#/shared/data/item-names.json').then(
      (m) => m.default as Array<ItemNameRow>,
    ),
  )

  const allStockpiles = useRepository(stockpileRepo)
  const allPinned = useRepository(pinnedSiteRepo)
  const allBlocked = useRepository(blockedPointRepo)
  const allRuns = useRepository(runRepo)
  const allRail = useRepository(railLinkRepo)

  // Page state in the URL (ADR 0008); each value is read on its own.
  const setSearch = useSetPageSearch()
  const tab = useTab()
  const selectedId = useSelectedParam()
  const runParam = useRunParam()
  const hiddenParam = useHiddenParam()
  const setTab = (next: Tab) => {
    if (next !== tab)
      setSearch({ tab: next === 'site' ? null : next }, { push: true })
  }
  /** Selects a site (or clears the selection), optionally switching tab in one step. */
  const select = (id: string | null, nextTab?: Tab) => {
    setSelNotice(false)
    const push = nextTab !== undefined && nextTab !== tab
    setSearch(
      {
        sel: id,
        ...(nextTab ? { tab: nextTab === 'site' ? null : nextTab } : {}),
      },
      { push },
    )
  }
  const setSelectedId = (id: string | null) => select(id)
  const filter = useMemo(
    () => parseHidden(hiddenParam ?? undefined),
    [hiddenParam],
  )
  const setFilter = (next: FilterState) =>
    setSearch({ hide: serializeHidden(next) ?? null })
  const [selNotice, setSelNotice] = useState(false)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const sidebarWidth = useUiPref('sidebarWidth')
  const asideRef = useRef<HTMLElement>(null)
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null)
  // Only crossing the bridges threshold re-renders the app, not every zoom frame.
  const zoomedForBridges = useZoomAtLeast(BRIDGES_ZOOM)
  // The road graph is ~0.7 MB: only fetch it once someone shows the roads, or zooms in
  // far enough to see bridges. Once loaded it stays cached.
  const tracedRoads = useQuery({
    ...tracedRoadsQuery,
    enabled: mapLayers.tracedRoads || (mapLayers.bridges && zoomedForBridges),
  })
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const [start, setStart] = useState<{ wx: number; wy: number } | null>(null)
  const [menu, setMenu] = useState<MapPoint | null>(null)
  const [railDraft, setRailDraftState] = useState<RailDraft | null>(null)
  // Clicks can come faster than renders: keep the latest draft for the next click.
  const railDraftRef = useRef<RailDraft | null>(null)
  const setRailDraft = (next: RailDraft | null) => {
    railDraftRef.current = next
    setRailDraftState(next)
  }
  const [railError, setRailError] = useState<string | null>(null)
  /** Text of a rail network being imported; null when the dialog is closed. */
  const [railImport, setRailImport] = useState<string | null>(null)
  const [importFor, setImportFor] = useState<{
    site: { id: string; label: string } | null
    text: string
  } | null>(null)
  const [pinEdit, setPinEdit] = useState<{
    site: PinnedSite
    isNew: boolean
  } | null>(null)
  const [run, setRun] = useState<SavedRun | null>(() => initialRun(runParam))
  /** A site picked with "Deliver here" while a run to another site is open. */
  const [retarget, setRetarget] = useState<{
    id: string
    label: string
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [planError, setPlanError] = useState<string | null>(null)
  const [highlightStep, setHighlightStep] = useState<number | null>(null)
  const [dataMessage, setDataMessage] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  // First-visit tour: `auto` marks the one that opened on its own, which may lead to the
  // feedback dialog.
  const onboarding = useOnboarding()
  const [tour, setTour] = useState<{ auto: boolean } | null>(null)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [tourWaitOver, setTourWaitOver] = useState(false)
  // Map labels switch to the UI font once it has loaded, so deck.gl builds its glyph
  // atlas from the right font.
  const [fontsReady, setFontsReady] = useState(false)
  useEffect(() => {
    let alive = true
    document.fonts
      .load(`600 12px 'Barlow Condensed'`)
      .then((faces) => {
        if (alive && faces.length > 0) setFontsReady(true)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  const mapFont = fontsReady ? MAP_FONT : MAP_FONT_FALLBACK

  // Ages are shown relative to "now"; a minute's resolution is plenty.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const war = snapshot.data?.war ?? null
  const shard = snapshot.data?.shard ?? ''
  const faction = factionFor(settings, war?.warId)

  const all = useMemo(
    () => (snapshot.data ? flattenSnapshot(snapshot.data) : []),
    [snapshot.data],
  )
  const visible = useMemo(() => applyFilter(all, filter), [all, filter])
  const territoryCells = useMemo(
    () => (statics.data ? buildTerritory(statics.data) : []),
    [statics.data],
  )
  const territory = useMemo(() => {
    const teams = territoryTeams(all)
    return territoryCells.map((c) => ({
      polygon: c.polygon,
      team: teams.get(territoryKey(c.region, c.town)) ?? null,
    }))
  }, [territoryCells, all])
  const menuRegion = menu ? regionAt(REGIONS, { x: menu.wx, y: menu.wy }) : null
  const victoryBases = useMemo(
    () => all.filter((s) => (s.flags & FLAG_VICTORY_BASE) !== 0),
    [all],
  )
  const byKey = useMemo(() => new Map(all.map((s) => [s.key, s])), [all])
  const byRegion = useMemo(() => {
    const m = new Map<string, Array<MapStructure>>()
    for (const s of all) {
      const list = m.get(s.region)
      if (list) list.push(s)
      else m.set(s.region, [s])
    }
    return m
  }, [all])
  const regionMeta = useMemo(
    () =>
      new Map<string, RegionSnapshot>(
        (snapshot.data?.regions ?? []).map((r) => [r.name, r]),
      ),
    [snapshot.data],
  )
  const warVictoryTowns = useMemo(() => victoryTowns(all), [all])
  const staleRegions = useMemo(
    () =>
      new Set(
        (snapshot.data?.regions ?? [])
          .filter((r) => r.stale)
          .map((r) => r.name),
      ),
    [snapshot.data],
  )

  // User data is scoped to the current war on this shard.
  const inWar = <T extends { shard: string; warId: string }>(x: T) =>
    war !== null && x.shard === shard && x.warId === war.warId
  const pinned = useMemo(
    () => allPinned.filter(inWar),
    [allPinned, shard, war?.warId],
  )
  const blocked = useMemo(
    () => allBlocked.filter(inWar),
    [allBlocked, shard, war?.warId],
  )
  const labels = useMemo(() => worldLabels(statics.data), [statics.data])
  const bridgeIndex = tracedRoads.data?.bridges ?? null
  const bridgeView = useMemo(
    () => (bridgeIndex ? mapBridges(bridgeIndex, labels, blocked) : null),
    [bridgeIndex, labels, blocked],
  )
  // Circles on the map: road blocks, and bridge marks that no longer match a bridge.
  const blockCircles = useMemo(
    () =>
      blocked.filter(
        (b) =>
          b.kind !== 'destroyed-bridge' ||
          (bridgeView !== null && bridgeView.unmatched.includes(b)),
      ),
    [blocked, bridgeView],
  )
  const railLinks = useMemo(
    () => allRail.filter(inWar),
    [allRail, shard, war?.warId],
  )
  const stations = useMemo(() => railStations(pinned), [pinned])
  const mapRail = useMemo(
    () => mapRailLinks(railLinks, stations, pinned),
    [railLinks, stations, pinned],
  )
  const trainSpeed =
    (recipeData && faction
      ? pickTrain(recipeData, faction, null)?.speed
      : null) ?? TRAIN_SPEED_FALLBACK
  const stationNear = (wx: number, wy: number) =>
    stations.find((s) => Math.hypot(s.wx - wx, s.wy - wy) <= RAIL_SNAP_UNITS) ??
    null

  /** Display name of the bridge at a point stored on a plan leg. */
  const bridgeNameAt = (p: [number, number]) => {
    const near = bridgeView?.bridges.find(
      (b) => Math.hypot(b.bridge.x - p[0], b.bridge.y - p[1]) < 1,
    )
    return near?.name ?? bridgeName({ x: p[0], y: p[1] }, labels)
  }
  const runs = useMemo(
    () => allRuns.filter(inWar).sort((a, b) => b.createdAt - a.createdAt),
    [allRuns, shard, war?.warId],
  )
  const pinnedById = useMemo(
    () => new Map(pinned.map((p) => [p.id, p])),
    [pinned],
  )

  const reconciled = useMemo(() => {
    if (!snapshot.data) return { stockpiles: [], changed: [] }
    return reconcile(
      allStockpiles,
      snapshot.data,
      all,
      new Set(pinned.map((p) => p.id)),
      Date.now(),
    )
  }, [allStockpiles, snapshot.data, all, pinned])
  useEffect(() => {
    // Persist rebinding and invalidation so they survive a reload.
    for (const sp of reconciled.changed) void stockpileRepo.upsert(sp)
  }, [reconciled.changed])

  const live = useMemo(
    () => reconciled.stockpiles.filter((r) => r.state !== 'archived'),
    [reconciled.stockpiles],
  )
  const archivedCount = reconciled.stockpiles.length - live.length
  const stockpilesBySite = useMemo(() => {
    const m = new Map<string, Array<Reconciled>>()
    for (const r of live) {
      const list = m.get(r.stockpile.siteId)
      if (list) list.push(r)
      else m.set(r.stockpile.siteId, [r])
    }
    return m
  }, [live])

  const sitePosition = (id: string): { wx: number; wy: number } | null => {
    const s = byKey.get(id)
    if (s) return { wx: s.wx, wy: s.wy }
    const p = pinnedById.get(id)
    return p ? { wx: p.wx, wy: p.wy } : null
  }
  const siteLabel = (id: string): string => {
    const s = byKey.get(id)
    if (s) return structureLabel(s)
    return pinnedById.get(id)?.name ?? 'Unknown site'
  }

  const selectedStructure = selectedId ? (byKey.get(selectedId) ?? null) : null
  const selectedPin = selectedId ? (pinnedById.get(selectedId) ?? null) : null
  const selectedLabel = selectedStructure
    ? structureLabel(selectedStructure)
    : (selectedPin?.name ?? null)
  const selectedStockpiles = selectedId
    ? (stockpilesBySite.get(selectedId) ?? [])
    : []

  const selectedPosition = selectedId ? sitePosition(selectedId) : null
  const centerOn = (pos: { wx: number; wy: number }) => mapView.flyTo(pos)

  // A linked selection: centre on it once, without animating, when it first resolves.
  // One that never resolves (another browser's pin, another war) is dropped.
  const linkedSel = useRef(selectedId)
  const pinsLoaded = snapshot.data !== undefined && war !== null
  useEffect(() => {
    const id = linkedSel.current
    if (!id || !pinsLoaded) return
    linkedSel.current = null
    if (selectedId !== id) return
    const pos = sitePosition(id)
    if (pos) mapView.jumpTo(pos)
    else {
      setSearch({ sel: null })
      setSelNotice(true)
    }
  })

  // The menu belongs to a spot on screen: moving the map closes it.
  const menuOpen = useRef(false)
  menuOpen.current = menu !== null
  useEffect(
    () =>
      mapView.subscribe(() => {
        if (menuOpen.current) setMenu(null)
      }),
    [],
  )

  // Esc closes the context menu first, then clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        return
      }
      if (document.querySelector('[role="dialog"]')) return
      if (menu) setMenu(null)
      else setSelectedId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu])

  const itemIndex = useMemo(
    () =>
      itemNames && recipeData
        ? buildItemIndex(
            itemNames,
            recipeData.vehicles.map((v) => v.name),
          )
        : null,
    [itemNames, recipeData],
  )

  // Pasting an export anywhere outside a text field opens the import dialog.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        return
      }
      const text = e.clipboardData?.getData('text') ?? ''
      if (looksLikeRailNetwork(text)) setRailImport(text)
      else if (parseStockpileExport(text).ok) {
        setImportFor({ site: null, text })
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  // --- Planning --------------------------------------------------------------
  const buildRequest = (
    core: RunCore,
    destinationId: string,
    startAt: { wx: number; wy: number } | null,
    onHand: Array<PickupSource>,
    vias: Array<RouteVia> = [],
  ): PlanRequest | null => {
    if (!faction || !recipeData) return null
    const sites: Array<PlanSite> = [
      ...all.map((s): PlanSite => ({
        id: s.key,
        label: structureLabel(s),
        wx: s.wx,
        wy: s.wy,
        iconType: s.iconType,
        team: s.team,
        capabilities: [],
      })),
      ...pinned.map((p): PlanSite => ({
        id: p.id,
        label: p.name,
        wx: p.wx,
        wy: p.wy,
        iconType: null,
        team: faction,
        capabilities: p.capabilities,
      })),
    ]
    if (onHand.length > 0 && startAt) {
      sites.push({
        id: ON_HAND,
        label: 'Already on hand',
        wx: startAt.wx,
        wy: startAt.wy,
        iconType: null,
        team: faction,
        capabilities: [],
      })
    }
    const stock = pickupSources({
      stockpiles: live,
      faction,
      now: Date.now(),
      freshHours: settings.stockpileFreshHours,
      maxHours: settings.stockpileMaxHours,
      crateCapacity: (item) => crateCapacity(recipeData, item),
      siteLabel,
    })
    return {
      goal: core.goal,
      destinationId,
      start: startAt,
      faction,
      transportName: core.transportName,
      options: {
        gatherMethod: settings.gatherMethod,
        allowMines: settings.allowMines,
        allowMpf: settings.allowMpf,
        allowSea: core.useSea,
        shipName: core.shipName,
        allowRail: core.useRail,
        trainCars: core.trainCars,
        selfDeliver: core.selfDeliver,
        compare: core.compare ?? 'auto',
        safeRoutesOnly: settings.safeRoutesOnly,
        craftFromScratch: core.craftFromScratch,
        stockOnly: core.stockOnly,
        deadlineSec:
          core.deadlineMin !== null ? Math.round(core.deadlineMin * 60) : null,
        locked: settings.lockedTech,
      },
      sites,
      blockedPoints: blocked.map((b) => ({
        x: b.wx,
        y: b.wy,
        radius: BLOCK_RADIUS,
        ...(b.kind ? { kind: b.kind } : {}),
      })),
      railLinks,
      pickups: stock.sources,
      onHand,
      agingStockpiles: stock.aging,
      ...(vias.length > 0 ? { vias } : {}),
    }
  }

  const runName = (core: RunCore): string => {
    const supplies = goalSupplies(core.goal)
    const first = supplies.at(0)
    const head = first
      ? `${first.crates} crate${first.crates === 1 ? '' : 's'} of ${first.item}${
          supplies.length > 1 ? ` + ${supplies.length - 1} more` : ''
        }`
      : ''
    if (core.goal.kind === 'vehicle') {
      return head ? `${core.goal.vehicle} with ${head}` : core.goal.vehicle
    }
    return head
  }

  const planNew = async (core: RunCore) => {
    if (!selectedId || !selectedLabel || !war) return
    const request = buildRequest(core, selectedId, start, [])
    if (!request) return
    setBusy(true)
    setPlanError(null)
    try {
      const plan = await requestPlan(request)
      setRun({
        id: newId('run'),
        shard,
        warId: war.warId,
        name: runName(core),
        createdAt: Date.now(),
        goal: core.goal,
        destinationId: selectedId,
        destinationLabel: selectedLabel,
        start,
        transportName: core.transportName,
        useSea: core.useSea,
        shipName: core.shipName,
        useRail: core.useRail,
        trainCars: core.trainCars,
        options: request.options,
        plan,
        done: [],
      })
      track({ name: 'plan-run', data: { goal: core.goal.kind } })
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Planning failed.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Plans the steps not ticked off again, from where the last ticked one ended. `change`
   * switches the route option (truck, ship, ships on or off), forces a comparison,
   * replaces the legs dragged onto other roads, or sends the run to another site.
   */
  const replan = async (
    change: Partial<
      Pick<
        RunCore,
        'transportName' | 'useSea' | 'shipName' | 'useRail' | 'compare'
      >
    > & {
      vias?: Array<RouteVia>
      destination?: { id: string; label: string }
    } = {},
  ) => {
    if (!run) return
    const destination = change.destination ?? {
      id: run.destinationId,
      label: run.destinationLabel,
    }
    const done = new Set(run.done)
    const steps = run.plan.steps
    // Goods from finished steps that no finished step has consumed are in the truck.
    const consumed = new Set(
      steps.filter((s) => done.has(s.taskId)).flatMap((s) => s.dependsOn),
    )
    const onHand: Array<PickupSource> = steps
      .filter(
        (s) =>
          done.has(s.taskId) &&
          !consumed.has(s.taskId) &&
          s.action !== 'start' &&
          s.action !== 'deliver' &&
          s.units > 0,
      )
      .map((s) => ({
        item: s.item,
        units: s.units,
        siteId: ON_HAND,
        label: 'Already on hand',
      }))
    const lastDone = [...steps]
      .reverse()
      .find((s) => done.has(s.taskId) && s.wx !== null && s.wy !== null)
    const startAt =
      lastDone && lastDone.wx !== null && lastDone.wy !== null
        ? { wx: lastDone.wx, wy: lastDone.wy }
        : run.start
    // A leg dragged from the start point means nothing once the run starts elsewhere,
    // nor one dragged into the old destination once the run goes somewhere else.
    const vias = (change.vias ?? run.vias ?? []).filter(
      (v) =>
        (v.from !== START_ID || startAt === run.start) &&
        (v.to !== run.destinationId || destination.id === run.destinationId),
    )
    const request = buildRequest(
      {
        goal: run.goal,
        transportName: change.transportName ?? run.transportName,
        useSea: change.useSea ?? run.useSea ?? true,
        shipName: change.shipName ?? run.shipName ?? '',
        useRail: change.useRail ?? run.useRail ?? false,
        trainCars: run.trainCars ?? settings.defaultTrainCars,
        // Runs saved before self-delivery had none.
        selfDeliver: run.options.selfDeliver ?? false,
        compare: change.compare,
        craftFromScratch: run.options.craftFromScratch,
        stockOnly: run.options.stockOnly ?? false,
        // Runs saved before deadlines existed have none.
        deadlineMin: run.options.deadlineSec
          ? run.options.deadlineSec / 60
          : null,
      },
      destination.id,
      startAt,
      startAt ? onHand : [],
      vias,
    )
    if (!request) return
    if (change.vias) {
      // Only the roads change: the run keeps the sites it already uses.
      request.keepSites = Object.fromEntries(
        steps
          .filter(
            (s) => !done.has(s.taskId) && s.siteId && s.siteId !== ON_HAND,
          )
          .map((s) => [s.taskId, s.siteId!]),
      )
    }
    setBusy(true)
    setPlanError(null)
    try {
      const plan = await requestPlan(request)
      const next: SavedRun = {
        ...run,
        destinationId: destination.id,
        destinationLabel: destination.label,
        transportName: request.transportName,
        useSea: request.options.allowSea,
        shipName: request.options.shipName,
        useRail: request.options.allowRail,
        trainCars: request.options.trainCars,
        options: request.options,
        plan,
        start: startAt,
        vias: vias.length > 0 ? vias : undefined,
        // What was on hand shows up as already-done pick-ups in the new plan.
        done: plan.steps
          .filter((s) => s.siteId === ON_HAND)
          .map((s) => s.taskId),
      }
      setRun(next)
      if (allRuns.some((r) => r.id === run.id)) await runRepo.upsert(next)
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Planning failed.')
    } finally {
      setBusy(false)
    }
  }

  /** Sends one leg through other via points (none: back to the quickest roads). */
  const rerouteLeg = (leg: PlanLeg, points: Array<[number, number]>) => {
    if (!run || !leg.from || !leg.to || busy) return
    void replan({
      vias: replaceVias(run.vias ?? [], leg.from, leg.to, points),
    })
    track({ name: 'leg-rerouted', data: { cleared: points.length === 0 } })
  }

  const closeRun = () => {
    if (!runSaved) unsavedRunStore.set(null)
    setRun(null)
    setPlanError(null)
    setHighlightStep(null)
  }

  /**
   * Opens the planner for a site. With a run open to another site, asks whether to send
   * that run there instead, plan a new one, or keep it as it is.
   */
  const deliverHere = (id: string) => {
    select(id, 'plan')
    if (run && run.destinationId !== id) {
      setRetarget({ id, label: siteLabel(id) })
    }
  }

  const runSaved = run !== null && allRuns.some((r) => r.id === run.id)
  // A saved run goes in the link; an unsaved one is held for this browser tab only.
  useEffect(() => {
    const wanted = run && runSaved ? run.id : null
    if (wanted !== runParam) setSearch({ run: wanted })
    if (run && !runSaved) unsavedRunStore.set(run)
    else if (run && unsavedRunStore.get()?.id === run.id)
      unsavedRunStore.set(null)
  }, [run, runSaved])
  // Links with a selection or run name the shard they belong to.
  useEffect(() => {
    const wanted =
      selectedId || runParam || settings.shard !== DEFAULT_SHARD
        ? settings.shard
        : null
    if (wanted !== shardParam) setSearch({ shard: wanted })
  }, [settings.shard, selectedId, runParam, shardParam])
  const toggleStep = (taskId: string) => {
    if (!run) return
    const done = run.done.includes(taskId)
      ? run.done.filter((d) => d !== taskId)
      : [...run.done, taskId]
    const next = { ...run, done }
    setRun(next)
    if (runSaved) void runRepo.upsert(next)
  }

  // --- Map layers --------------------------------------------------------------
  const stockpileMarkers = useMemo(() => {
    const out: Array<{ wx: number; wy: number; aging: boolean }> = []
    for (const [siteId, list] of stockpilesBySite) {
      const s = byKey.get(siteId)
      const p = pinnedById.get(siteId)
      const pos = s ? { wx: s.wx, wy: s.wy } : p ? { wx: p.wx, wy: p.wy } : null
      if (!pos) continue
      const usable = list.some(
        (r) =>
          r.state === 'current' &&
          freshness(
            r.stockpile.importedAt,
            now,
            settings.stockpileFreshHours,
            settings.stockpileMaxHours,
          ) === 'fresh',
      )
      out.push({ ...pos, aging: !usable })
    }
    return out
  }, [
    stockpilesBySite,
    byKey,
    pinnedById,
    now,
    settings.stockpileFreshHours,
    settings.stockpileMaxHours,
  ])
  const doneSet = useMemo(() => new Set(run?.done ?? []), [run?.done])
  const underlayLayers = useMemo(
    () => underlays({ stockpileSites: stockpileMarkers }),
    [stockpileMarkers],
  )
  // Legs can be dragged onto other roads, except mid-replan or while drawing track.
  const routeEditable = run !== null && !busy && railDraft === null
  const overlayLayers = useMemo(
    () =>
      overlays({
        plan: run?.plan ?? null,
        done: doneSet,
        highlightStep,
        pinnedSites: pinned,
        blockedPoints: blockCircles,
        blockedRadius: BLOCK_RADIUS,
        start: run ? run.start : start,
        selectedId,
        font: mapFont,
        editable: routeEditable,
      }),
    [
      run,
      doneSet,
      highlightStep,
      pinned,
      blockCircles,
      start,
      routeEditable,
      selectedId,
      mapFont,
    ],
  )
  // The track being drawn, ends included, in world points.
  const draftPath = useMemo((): Array<[number, number]> | null => {
    if (railDraft?.kind !== 'draw') return null
    const at = (end: RailEnd): [number, number] | null => {
      if (!isStationEnd(end)) return end.junction
      const s = pinned.find((p) => p.id === end.station)
      return s ? [s.wx, s.wy] : null
    }
    const a = at(railDraft.from)
    const b = railDraft.to ? at(railDraft.to) : null
    return [a, ...railDraft.points, b].filter(
      (p): p is [number, number] => p !== null,
    )
  }, [railDraft, pinned])
  const allOverlayLayers = useMemo(
    () => [
      ...railLayers({
        links: mapRail,
        draftPath,
        visible: mapLayers.rail,
      }),
      ...overlayLayers,
    ],
    [mapRail, draftPath, mapLayers.rail, overlayLayers],
  )

  /** Saves the track being drawn. Returns an error to show, or null. */
  const finishDraft = (draft: RailDraft & { kind: 'draw' }): string | null => {
    if (!war) return 'No war is loaded.'
    if (draft.linkId) {
      const link = railLinks.find((l) => l.id === draft.linkId)
      if (!link) return 'That rail link no longer exists.'
      void railLinkRepo.upsert({ ...link, points: draft.points })
      return null
    }
    const last = draft.points.at(-1)
    if (!last) return 'Click along the track, then end it on a station.'
    const station = stationNear(last[0], last[1])
    const onTrack = station
      ? null
      : pointOnDrawnTrack(mapRail, last[0], last[1], RAIL_SNAP_UNITS)
    if (!station && !onTrack) {
      return 'End the track on a rail station or on other drawn track.'
    }
    const to: RailEnd = station
      ? { station: station.id }
      : { junction: onTrack! }
    void railLinkRepo.upsert({
      id: newId('rail'),
      shard,
      warId: war.warId,
      from: draft.from,
      to,
      points: draft.points.slice(0, -1),
      createdAt: Date.now(),
    })
    return null
  }

  /** Left clicks while linking stations or drawing track. */
  const onMapClick = (p: MapPoint): boolean => {
    const draft = railDraftRef.current
    if (!draft) return false
    if (draft.kind === 'pick') {
      const target = stationNear(p.wx, p.wy)
      if (!target || target.id === draft.fromSiteId || !war) {
        setRailError('Click another rail station, or press Esc to cancel.')
        return true
      }
      const ends = [draft.fromSiteId, target.id]
      const exists = railLinks.some(
        (l) =>
          isStationEnd(l.from) &&
          isStationEnd(l.to) &&
          ends.includes(l.from.station) &&
          ends.includes(l.to.station),
      )
      if (!exists) {
        const link: RailLink = {
          id: newId('rail'),
          shard,
          warId: war.warId,
          from: { station: draft.fromSiteId },
          to: { station: target.id },
          points: [],
          createdAt: Date.now(),
        }
        void railLinkRepo.upsert(link)
      }
      setRailDraft(null)
      setRailError(null)
      return true
    }
    // Drawing: a click on a station or other track ends new track there.
    const next = { ...draft, points: [...draft.points, [p.wx, p.wy]] }
    setRailError(null)
    if (
      !draft.linkId &&
      draft.points.length > 0 &&
      (stationNear(p.wx, p.wy) ||
        pointOnDrawnTrack(mapRail, p.wx, p.wy, RAIL_SNAP_UNITS))
    ) {
      const error = finishDraft(next as RailDraft & { kind: 'draw' })
      if (error) setRailError(error)
      else setRailDraft(null)
      return true
    }
    setRailDraft(next as RailDraft)
    return true
  }

  useEffect(() => {
    if (!railDraft) return
    const onKey = (e: KeyboardEvent) => {
      const draft = railDraftRef.current
      if (!draft) return
      if (e.target instanceof HTMLInputElement) return
      if (e.key === 'Escape') {
        setRailDraft(null)
        setRailError(null)
      } else if (e.key === 'Backspace' && draft.kind === 'draw') {
        e.preventDefault()
        setRailDraft({ ...draft, points: draft.points.slice(0, -1) })
      } else if (e.key === 'Enter' && draft.kind === 'draw') {
        const error = finishDraft(draft)
        if (error) setRailError(error)
        else setRailDraft(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Why the open run's route no longer works: destroyed bridges, broken rail.
  const routeIssues = useMemo(() => {
    if (!run) return []
    const out: Array<string> = []
    const done = new Set(run.done)
    const network =
      stations.length >= 2
        ? buildRailGraph(
            stations.map((s) => ({ id: s.id, wx: s.wx, wy: s.wy })),
            railLinks,
          )
        : null
    for (const leg of run.plan.legs) {
      const step = run.plan.steps[leg.toStep] as
        (typeof run.plan.steps)[number] | undefined
      if (!step || done.has(step.taskId)) continue
      for (const point of leg.bridges ?? []) {
        const down = bridgeView?.bridges.find(
          (b) =>
            b.destroyed &&
            Math.hypot(b.bridge.x - point[0], b.bridge.y - point[1]) < 1,
        )
        if (down) out.push(`It crosses ${down.name}, now marked destroyed.`)
      }
      const rail = leg.rail
      // Runs planned before station ids were kept cannot be checked.
      if (!rail?.fromStationId || !rail.toStationId) continue
      const line = `${rail.fromStation} → ${rail.toStation}`
      const a = network?.stationVertex.get(rail.fromStationId)
      const b = network?.stationVertex.get(rail.toStationId)
      if (a === undefined || b === undefined) {
        out.push(`The rail line ${line} lost a station or all its links.`)
        continue
      }
      const reach = shortestPaths(network!.graph, a, {
        speed: { road: 1, offRoad: 1 },
      })
      if (!Number.isFinite(reach.time[b])) {
        out.push(`The rail line ${line} no longer joins its stations.`)
      }
    }
    return [...new Set(out)]
  }, [run, bridgeView, stations, railLinks])

  const blockNear = menu
    ? blockCircles.find(
        (b) => Math.hypot(b.wx - menu.wx, b.wy - menu.wy) <= BLOCK_RADIUS * 1.5,
      )
    : undefined
  const bridgeHit =
    menu && bridgeIndex
      ? nearestBridge(bridgeIndex, menu.wx, menu.wy, BRIDGE_MATCH_UNITS / 2)
      : null
  const bridgeNear = bridgeHit
    ? (bridgeView?.bridges[bridgeHit.id] ?? null)
    : null
  // The base or pinned site right-clicked, if it still exists.
  const menuSiteId =
    menu?.siteId && sitePosition(menu.siteId) ? menu.siteId : null
  const menuStation = menu ? stationNear(menu.wx, menu.wy) : null
  const menuLink =
    menu && !menuStation
      ? nearestRailLink(mapRail, menu.wx, menu.wy, RAIL_SNAP_UNITS / 2)
      : null
  const menuTrackPoint =
    menu && !menuStation
      ? pointOnDrawnTrack(mapRail, menu.wx, menu.wy, RAIL_SNAP_UNITS / 2)
      : null
  // The user's marks on this bridge (normally one).
  const bridgeMarks = bridgeHit
    ? blocked.filter(
        (b) =>
          b.kind === 'destroyed-bridge' &&
          nearestBridge(bridgeIndex!, b.wx, b.wy)?.id === bridgeHit.id,
      )
    : []

  // Selections and the open run belong to the old shard's war.
  const changeShard = (next: ShardId) => {
    if (next === settings.shard) return
    setSearch({ sel: null, run: null })
    setHover(null)
    setMenu(null)
    setStart(null)
    setRun(null)
    unsavedRunStore.set(null)
    setPlanError(null)
    setHighlightStep(null)
    settingsStore.patch({ shard: next, shardPicked: true })
    track({ name: 'shard-changed', data: { shard: next } })
  }

  // Destroyed-bridge marks of this war, as shared in a rail network export.
  const destroyedBridgePoints = useMemo(
    () =>
      blocked
        .filter((b) => b.kind === 'destroyed-bridge')
        .map((b) => ({ x: b.wx, y: b.wy })),
    [blocked],
  )
  const railMine = useMemo(
    () => ({
      sites: pinned,
      links: railLinks,
      destroyedBridges: destroyedBridgePoints,
    }),
    [pinned, railLinks, destroyedBridgePoints],
  )
  const copyRailNetwork = () => {
    if (!war) return
    const text = exportRailNetwork({
      shard,
      warId: war.warId,
      sites: pinned,
      links: railLinks,
      destroyedBridges: destroyedBridgePoints,
      now: Date.now(),
    })
    navigator.clipboard.writeText(text).then(
      () =>
        setDataMessage(
          'Rail network copied. Paste it into this page in another browser to share it.',
        ),
      () => setDataMessage('The clipboard is not available here.'),
    )
  }
  const applyRailImport = async (plan: RailMergePlan) => {
    if (!war) return
    for (const s of [...plan.addStations, ...plan.mergeStations]) {
      await pinnedSiteRepo.upsert(s)
    }
    for (const l of [...plan.addLinks, ...plan.replaceLinks]) {
      await railLinkRepo.upsert(l)
    }
    for (const b of plan.addDestroyedBridges) {
      await blockedPointRepo.upsert({
        id: newId('bridge'),
        shard,
        warId: war.warId,
        wx: b.x,
        wy: b.y,
        kind: 'destroyed-bridge',
      })
    }
    setRailImport(null)
    setDataMessage('Rail network imported.')
  }

  const downloadBackup = () => {
    const blob = new Blob([exportBackup()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `foxhole-logistics-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  // --- Tour ------------------------------------------------------------------------
  const openTour = (auto: boolean) => {
    setTab('site')
    setMenu(null)
    setTour({ auto })
  }
  const closeTour = (completed: boolean) => {
    const firstEver = onboardingStore.get().seenVersion === 0
    onboardingStore.markSeen()
    track({ name: 'tour', data: { completed } })
    if (tour?.auto && firstEver) setFeedbackOpen(true)
    setTour(null)
  }
  const tourDue = onboarding.seenVersion < TOUR_VERSION
  const tourAutoStarted = useRef(false)
  // Wait for war data so the faction picker can be shown; give up after 5 s.
  useEffect(() => {
    if (!tourDue) return
    const timer = setTimeout(() => setTourWaitOver(true), 5_000)
    return () => clearTimeout(timer)
  }, [tourDue])
  useEffect(() => {
    if (!tourDue || tourAutoStarted.current) return
    if (!war && !tourWaitOver && !snapshot.isError) return
    tourAutoStarted.current = true
    openTour(true)
  }, [tourDue, war, tourWaitOver, snapshot.isError])

  const tabButton = (id: Tab, label: string, tourId?: string) => (
    <button
      type="button"
      role="tab"
      data-tour={tourId}
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`-mb-px flex-1 border-b-2 px-2 py-2 font-display text-xs font-semibold uppercase tracking-[0.12em] ${
        tab === id
          ? 'border-khaki-400 text-ink-50'
          : 'border-transparent text-ink-400 hover:text-ink-200'
      }`}
    >
      {label}
    </button>
  )

  return (
    <ActionSlotProvider value={actionSlot}>
      <div className="flex h-screen w-screen overflow-hidden bg-ink-950 text-ink-100">
        <aside
          ref={asideRef}
          style={{
            width: clampSidebarWidth(sidebarWidth, window.innerWidth),
          }}
          className="relative flex shrink-0 flex-col border-r border-ink-800 bg-ink-900"
        >
          <SidebarResizer target={asideRef} />
          <header className="space-y-2.5 border-b border-ink-800 px-4 pb-3 pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <h1 className="truncate font-display text-lg font-bold uppercase leading-none tracking-[0.16em] text-ink-50">
                Foxhole <span className="text-khaki-400">Logistics</span>
              </h1>
              <span
                data-tour="help"
                className="flex shrink-0 items-center gap-0.5"
              >
                <button
                  type="button"
                  title="Show the tour"
                  aria-label="Show the tour"
                  className="rounded-sm p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                  onClick={() => openTour(false)}
                >
                  <CircleHelp className="size-4" />
                </button>
                <button
                  type="button"
                  title="Feedback and contact"
                  aria-label="Feedback and contact"
                  className="rounded-sm p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                  onClick={() => setFeedbackOpen(true)}
                >
                  <MessageSquare className="size-4" />
                </button>
                <a
                  href={ISSUES_URL}
                  target="_blank"
                  rel="noreferrer"
                  title="Open an issue on GitHub"
                  aria-label="Open an issue on GitHub"
                  className="rounded-sm p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                >
                  <GithubIcon className="size-4" />
                </a>
                <button
                  type="button"
                  title="Credits and licences"
                  aria-label="Credits and licences"
                  className="rounded-sm p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                  onClick={() => setCreditsOpen(true)}
                >
                  <Info className="size-4" />
                </button>
              </span>
            </div>
            <WarStrip
              shard={settings.shard}
              onShardChange={changeShard}
              war={war}
              regions={snapshot.data?.regions ?? []}
              victoryTowns={warVictoryTowns}
              generatedAt={snapshot.data?.generatedAt ?? 0}
              now={now}
              faction={faction}
            />
          </header>
          <div role="tablist" className="flex border-b border-ink-700 px-2">
            {tabButton('site', 'Map')}
            {tabButton('plan', run ? 'Run ●' : 'Plan a run', 'plan-tab')}
            {tabButton('data', 'My data', 'data-tab')}
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-gutter:stable]">
            {tab === 'site' && (
              <>
                <section className="space-y-2">
                  <SectionTitle
                    aside={
                      selectedId && (
                        <span className="flex items-center gap-1">
                          {selectedPosition && (
                            <button
                              type="button"
                              title="Center the map on it"
                              aria-label="Center the map on the selection"
                              className="rounded-sm p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                              onClick={() => centerOn(selectedPosition)}
                            >
                              <Crosshair className="size-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Clear selection (Esc)"
                            aria-label="Clear selection"
                            className="rounded-sm p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                            onClick={() => setSelectedId(null)}
                          >
                            <X className="size-3.5" />
                          </button>
                        </span>
                      )
                    }
                  >
                    Selected
                  </SectionTitle>
                  {selectedStructure && (
                    <StructureInfo
                      structure={selectedStructure}
                      regionStructures={
                        byRegion.get(selectedStructure.region) ?? []
                      }
                      region={regionMeta.get(selectedStructure.region)}
                      now={now}
                      variant="panel"
                    />
                  )}
                  {selectedPin && (
                    <div className="space-y-2.5">
                      <PinCard
                        site={selectedPin}
                        stockpiles={selectedStockpiles}
                        now={now}
                      />
                    </div>
                  )}
                  {selNotice && !selectedId && (
                    <Notice tone="warn">
                      That site isn&apos;t on this map: it may be a pinned site
                      from another browser, or from another war.
                    </Notice>
                  )}
                  {!selectedId && (
                    <div className="space-y-1.5 rounded-sm border border-dashed border-ink-700 p-3 text-xs leading-relaxed text-ink-400">
                      <div>
                        <span className="text-ink-200">Hover</span> an icon for
                        its details, <span className="text-ink-200">click</span>{' '}
                        to select it.
                      </div>
                      <div>
                        <span className="text-ink-200">Right-click</span> the
                        map to set a start point, pin a site or block a road.
                      </div>
                      <div>
                        <span className="text-ink-200">Paste</span> a stockpile
                        export anywhere to import it.
                      </div>
                      <div>
                        The <span className="text-ink-200">layers</span> button
                        on the map chooses what is shown.
                      </div>
                    </div>
                  )}
                  {selectedStockpiles.map((entry) => (
                    <StockpileCard
                      key={entry.stockpile.id}
                      entry={entry}
                      now={now}
                      freshHours={settings.stockpileFreshHours}
                      maxHours={settings.stockpileMaxHours}
                      onDelete={() =>
                        void stockpileRepo.remove(entry.stockpile.id)
                      }
                    />
                  ))}
                  {selectedId && selectedLabel && (
                    <SidebarActions>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          onClick={() => deliverHere(selectedId)}
                        >
                          Deliver here
                        </Button>
                        {(selectedPin ||
                          selectedStructure?.def.stockpileCapable) && (
                          <Button
                            onClick={() =>
                              setImportFor({
                                site: { id: selectedId, label: selectedLabel },
                                text: '',
                              })
                            }
                          >
                            Import stockpile
                          </Button>
                        )}
                        {selectedPin && (
                          <Button
                            onClick={() =>
                              setPinEdit({ site: selectedPin, isNew: false })
                            }
                          >
                            Edit site
                          </Button>
                        )}
                      </div>
                    </SidebarActions>
                  )}
                </section>
              </>
            )}

            {tab === 'plan' &&
              (faction && recipeData && itemNames ? (
                <PlannerPanel
                  data={recipeData}
                  catalog={itemNames}
                  faction={faction}
                  destinationLabel={selectedLabel}
                  hasStart={start !== null}
                  onClearStart={() => setStart(null)}
                  busy={busy}
                  error={planError}
                  onPlan={(core) => void planNew(core)}
                  run={run}
                  runSaved={runSaved}
                  onToggleStep={toggleStep}
                  onSaveRun={() => run && void runRepo.upsert(run)}
                  onReplan={(change) => void replan(change)}
                  onCloseRun={closeRun}
                  onHighlight={setHighlightStep}
                  bridgeName={bridgeNameAt}
                  hasRail={railLinks.length > 0}
                  routeIssues={routeIssues}
                  onResetRoads={(leg) => rerouteLeg(leg, [])}
                />
              ) : (
                <Notice tone="info">
                  {faction
                    ? 'Loading recipe data…'
                    : 'Pick your faction above to plan a run.'}
                </Notice>
              ))}

            {tab === 'data' && (
              <>
                <section className="space-y-2">
                  <SectionTitle>Stockpiles</SectionTitle>
                  <div className="text-xs text-ink-400">
                    {live.length} imported this war. Paste an export anywhere on
                    the page, or use the button.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      disabled={!war || !itemIndex}
                      onClick={() => setImportFor({ site: null, text: '' })}
                    >
                      Import stockpile
                    </Button>
                    {archivedCount > 0 && (
                      <Button
                        variant="danger"
                        onClick={() =>
                          void stockpileRepo.replaceAll(
                            live.map((r) => r.stockpile),
                          )
                        }
                      >
                        Delete {archivedCount} from past wars
                      </Button>
                    )}
                  </div>
                </section>
                <section className="space-y-2">
                  <SectionTitle>Saved runs</SectionTitle>
                  {runs.length === 0 && (
                    <div className="text-xs text-ink-500">
                      No saved runs this war.
                    </div>
                  )}
                  {runs.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 rounded border border-ink-800 bg-ink-950/60 px-2 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        className="min-w-0 text-left hover:text-khaki-300"
                        onClick={() => {
                          setRun(r)
                          setTab('plan')
                        }}
                      >
                        <div className="truncate font-medium">{r.name}</div>
                        <div className="truncate text-ink-500">
                          To {r.destinationLabel} · {r.done.length}/
                          {r.plan.steps.length} steps done
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete run ${r.name}`}
                        className="text-ink-500 hover:text-red-300"
                        onClick={() => {
                          void runRepo.remove(r.id)
                          if (run?.id === r.id) setRun(null)
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </section>
                <section className="space-y-2">
                  <SectionTitle>Rail network</SectionTitle>
                  <div className="text-xs text-ink-400">
                    {railLinks.length} rail link
                    {railLinks.length === 1 ? '' : 's'} and {stations.length}{' '}
                    station{stations.length === 1 ? '' : 's'} this war. Share
                    them, with destroyed bridges, as text: paste it anywhere on
                    the page to import.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={
                        !war ||
                        (stations.length === 0 && railLinks.length === 0)
                      }
                      onClick={copyRailNetwork}
                    >
                      Copy rail network
                    </Button>
                    <Button disabled={!war} onClick={() => setRailImport('')}>
                      Paste rail network
                    </Button>
                  </div>
                </section>
                <section className="space-y-2">
                  <SectionTitle>Backup</SectionTitle>
                  <div className="text-xs text-ink-400">
                    Your stockpiles, pinned sites, blocked roads, rail links and
                    runs are stored only in this browser.
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={downloadBackup}>Download backup</Button>
                    <label className="cursor-pointer rounded border border-ink-600 bg-ink-800 px-2.5 py-1 text-xs font-medium hover:bg-ink-700">
                      Restore backup
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          e.target.value = ''
                          if (!file) return
                          void file
                            .text()
                            .then(importBackup)
                            .then(
                              (n) => setDataMessage(`Restored ${n} records.`),
                              (err: unknown) =>
                                setDataMessage(
                                  err instanceof Error
                                    ? err.message
                                    : 'That file could not be read.',
                                ),
                            )
                        }}
                      />
                    </label>
                  </div>
                  {dataMessage && <Notice tone="info">{dataMessage}</Notice>}
                </section>
              </>
            )}
          </div>

          <div ref={setActionSlot} className={actionBarClass} />
        </aside>

        <main
          data-tour="map"
          className="relative min-w-0 flex-1"
          onClick={() => setMenu(null)}
        >
          <WorldMap
            structures={visible}
            staticData={statics.data}
            staleRegions={staleRegions}
            selectedId={selectedId}
            onHover={setHover}
            onSelect={(id) => {
              if (id === selectedId) return
              select(id, id && tab === 'data' ? 'site' : undefined)
            }}
            onContextMenu={(p) => {
              // Right-click ends nothing while drawing; Esc or the banner does.
              if (!railDraft) setMenu(p)
            }}
            onMapClick={onMapClick}
            onRouteDrop={routeEditable ? rerouteLeg : undefined}
            territory={territory}
            victoryBases={victoryBases}
            layers={mapLayers}
            immManifest={immManifest}
            tracedRoads={tracedRoads.data ?? null}
            bridges={bridgeView?.bridges ?? null}
            underlayLayers={underlayLayers}
            overlayLayers={allOverlayLayers}
            font={mapFont}
          />
          <MapControls
            filter={filter}
            onFilterChange={setFilter}
            structures={all}
            visibleCount={visible.length}
            layers={mapLayers}
            immManifest={immManifest}
            roadsMissing={tracedRoads.isSuccess && !tracedRoads.data}
          />
          <MapAttribution onOpen={() => setCreditsOpen(true)} />

          {(() => {
            const banner =
              snapshot.isError && !snapshot.data
                ? {
                    tone: 'border-l-red-500',
                    text: `Live data for ${shardById(settings.shard).label} is unavailable right now. The map will fill in when the War API responds, or pick another shard.`,
                  }
                : snapshot.data?.status === 'degraded'
                  ? {
                      tone: 'border-l-orange-400',
                      text: `${staleRegions.size} region${staleRegions.size === 1 ? '' : 's'} could not be refreshed and show older data (tinted on the map).`,
                    }
                  : snapshot.isPending
                    ? {
                        tone: 'border-l-khaki-400',
                        text: 'Loading live map data…',
                      }
                    : null
            return (
              banner && (
                <div
                  role="status"
                  className={`panel absolute left-1/2 top-4 z-10 max-w-md -translate-x-1/2 rounded-sm border-l-2 px-3 py-2 text-xs text-ink-100 ${banner.tone}`}
                >
                  {banner.text}
                </div>
              )
            )
          })()}

          {hover && !menu && hover.kind === 'structure' && (
            <MapTooltip x={hover.x} y={hover.y}>
              <StructureInfo
                structure={hover.structure}
                regionStructures={byRegion.get(hover.structure.region) ?? []}
                region={regionMeta.get(hover.structure.region)}
                now={now}
                variant="hover"
              />
              {(stockpilesBySite.get(hover.structure.key) ?? []).map(
                (entry) => (
                  <StockpileCard
                    key={entry.stockpile.id}
                    entry={entry}
                    now={now}
                    freshHours={settings.stockpileFreshHours}
                    maxHours={settings.stockpileMaxHours}
                    compact
                  />
                ),
              )}
              <HoverHint>
                {hover.structure.key === selectedId
                  ? 'Selected · details in the side panel'
                  : 'Click to select · right-click for actions'}
              </HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'pin' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <PinCard
                site={hover.site}
                stockpiles={stockpilesBySite.get(hover.site.id) ?? []}
                now={now}
              />
              <HoverHint>Click to select and edit</HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'stop' && run && (
            <MapTooltip x={hover.x} y={hover.y}>
              <StopCard
                stop={hover.stop}
                plan={run.plan}
                done={doneSet}
                bridgeName={bridgeNameAt}
              />
              <HoverHint>Tick steps off in the Run tab</HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'block' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <BlockCard radiusMetres={BLOCK_RADIUS_METRES} />
              <HoverHint>Right-click it to remove</HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'bridge' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <BridgeCard bridge={hover.bridge} />
              <HoverHint>
                Right-click it to mark it{' '}
                {hover.bridge.destroyed ? 'repaired' : 'destroyed'}
              </HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'rail' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <RailCard link={hover.link} trainSpeed={trainSpeed} />
              <HoverHint>
                Right-click it to draw its track or delete it
              </HoverHint>
            </MapTooltip>
          )}
          {railDraft && (
            <div
              role="status"
              className="panel absolute bottom-4 left-1/2 z-10 flex max-w-lg -translate-x-1/2 flex-wrap items-center gap-2 rounded-sm border-l-2 border-l-khaki-400 px-3 py-2 text-xs text-ink-100"
            >
              <span className="min-w-0 flex-1">
                {railDraft.kind === 'pick'
                  ? 'Click the rail station to link to.'
                  : railDraft.linkId
                    ? 'Click along the track between the two stations. Enter saves, Backspace undoes a point.'
                    : 'Click along the track and end it on a rail station or on other drawn track. Backspace undoes a point.'}
                {railError && (
                  <span className="block text-amber-300">{railError}</span>
                )}
              </span>
              {railDraft.kind === 'draw' && (
                <Button
                  variant="primary"
                  onClick={() => {
                    const error = finishDraft(railDraft)
                    if (error) setRailError(error)
                    else setRailDraft(null)
                  }}
                >
                  Save track
                </Button>
              )}
              <Button
                onClick={() => {
                  setRailDraft(null)
                  setRailError(null)
                }}
              >
                Cancel
              </Button>
            </div>
          )}
          {hover && !menu && hover.kind === 'start' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <StartCard inRun={run !== null} />
              <HoverHint>Right-click elsewhere to move it</HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'leg' && run && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <LegCard leg={hover.leg} plan={run.plan} />
              <HoverHint>Drag the line to choose other roads</HoverHint>
            </MapTooltip>
          )}
          {hover && !menu && hover.kind === 'via' && (
            <MapTooltip x={hover.x} y={hover.y} width="narrow">
              <ViaCard />
              <HoverHint>
                Drag it to move it. Right-click to remove it
              </HoverHint>
            </MapTooltip>
          )}

          {menu && (
            <MapMenu x={menu.x} y={menu.y}>
              {menuRegion && (
                <div className="border-b border-ink-700 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-wider text-ink-400">
                  {menuRegion.displayName} ·{' '}
                  {(() => {
                    const n = toRegion(menuRegion, { x: menu.wx, y: menu.wy })
                    return gridRef(n.x, n.y)
                  })()}
                </div>
              )}
              {[
                ...(menu.via && routeEditable
                  ? [
                      {
                        label: 'Remove this route point',
                        icon: Undo2,
                        run: () => {
                          const { leg, index } = menu.via!
                          rerouteLeg(
                            leg,
                            (leg.vias ?? []).filter((_, i) => i !== index),
                          )
                        },
                      },
                    ]
                  : []),
                ...(menu.leg?.vias && routeEditable
                  ? [
                      {
                        label: 'Use the quickest roads for this leg',
                        icon: Undo2,
                        run: () => rerouteLeg(menu.leg!, []),
                      },
                    ]
                  : []),
                ...(menuSiteId
                  ? [
                      {
                        label: 'Deliver here',
                        icon: PackageCheck,
                        run: () => deliverHere(menuSiteId),
                      },
                    ]
                  : []),
                {
                  label: 'Start my run here',
                  icon: Flag,
                  run: () => setStart({ wx: menu.wx, wy: menu.wy }),
                },
                {
                  label: 'Pin a site here',
                  icon: MapPin,
                  disabled: !war,
                  run: () =>
                    war &&
                    setPinEdit({
                      isNew: true,
                      site: {
                        id: newId('pin'),
                        shard,
                        warId: war.warId,
                        kind: 'facility',
                        name: '',
                        wx: menu.wx,
                        wy: menu.wy,
                        capabilities: [],
                        createdAt: Date.now(),
                      },
                    }),
                },
                ...(menuStation
                  ? [
                      {
                        label: `Link rail from ${menuStation.name || 'this station'} to…`,
                        icon: TrainFront,
                        disabled: !war || stations.length < 2,
                        run: () => {
                          setRailError(null)
                          setRailDraft({
                            kind: 'pick',
                            fromSiteId: menuStation.id,
                          })
                        },
                      },
                      {
                        label: 'Draw new track from this station',
                        icon: Spline,
                        disabled: !war,
                        run: () => {
                          setRailError(null)
                          setRailDraft({
                            kind: 'draw',
                            linkId: null,
                            from: { station: menuStation.id },
                            to: null,
                            points: [],
                          })
                        },
                      },
                    ]
                  : []),
                ...(menuLink
                  ? [
                      {
                        label:
                          menuLink.state === 'straight'
                            ? 'Draw the track for this rail link'
                            : 'Redraw the track of this rail link',
                        icon: Spline,
                        disabled: !war,
                        run: () => {
                          setRailError(null)
                          setRailDraft({
                            kind: 'draw',
                            linkId: menuLink.link.id,
                            from: menuLink.link.from,
                            to: menuLink.link.to,
                            points: [],
                          })
                        },
                      },
                      {
                        label: 'Delete this rail link',
                        icon: Trash2,
                        run: () => void railLinkRepo.remove(menuLink.link.id),
                      },
                    ]
                  : []),
                ...(menuTrackPoint
                  ? [
                      {
                        label: 'Draw a branch from this track',
                        icon: GitBranch,
                        disabled: !war,
                        run: () => {
                          setRailError(null)
                          setRailDraft({
                            kind: 'draw',
                            linkId: null,
                            from: { junction: menuTrackPoint },
                            to: null,
                            points: [],
                          })
                        },
                      },
                    ]
                  : []),
                ...(bridgeNear
                  ? [
                      bridgeNear.destroyed
                        ? {
                            label: `Mark ${bridgeNear.name} repaired`,
                            icon: Wrench,
                            run: () => {
                              for (const m of bridgeMarks) {
                                void blockedPointRepo.remove(m.id)
                              }
                            },
                          }
                        : {
                            label: `Mark ${bridgeNear.name} destroyed`,
                            icon: Construction,
                            disabled: !war,
                            run: () =>
                              war &&
                              void blockedPointRepo.upsert({
                                id: newId('bridge'),
                                shard,
                                warId: war.warId,
                                wx: bridgeNear.bridge.x,
                                wy: bridgeNear.bridge.y,
                                kind: 'destroyed-bridge',
                              }),
                          },
                    ]
                  : []),
                blockNear
                  ? {
                      label: 'Remove road block',
                      icon: Undo2,
                      run: () => void blockedPointRepo.remove(blockNear.id),
                    }
                  : {
                      label: 'Block the road here',
                      icon: OctagonX,
                      disabled: !war,
                      run: () =>
                        war &&
                        void blockedPointRepo.upsert({
                          id: newId('block'),
                          shard,
                          warId: war.warId,
                          wx: menu.wx,
                          wy: menu.wy,
                        }),
                    },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-ink-100 hover:bg-ink-800 disabled:text-ink-600"
                  onClick={() => {
                    item.run()
                    setMenu(null)
                  }}
                >
                  <item.icon
                    className="size-4 text-ink-400"
                    aria-hidden="true"
                  />
                  {item.label}
                </button>
              ))}
            </MapMenu>
          )}
        </main>

        {importFor && war && itemIndex && (
          <ImportDialog
            key={importFor.text}
            shard={shard}
            warId={war.warId}
            faction={faction}
            structures={all}
            pinnedSites={pinned}
            itemIndex={itemIndex}
            openedFor={importFor.site}
            initialText={importFor.text}
            onClose={() => setImportFor(null)}
            onSave={(stockpile, newPin) => {
              if (newPin) void pinnedSiteRepo.upsert(newPin)
              // Re-importing the same named stockpile at a site replaces the old one.
              const kept = allStockpiles.filter(
                (s) =>
                  !(
                    s.shard === stockpile.shard &&
                    s.warId === stockpile.warId &&
                    s.siteId === stockpile.siteId &&
                    s.name === stockpile.name
                  ),
              )
              void stockpileRepo.replaceAll([...kept, stockpile])
              track({
                name: 'stockpile-imported',
                data: { newSite: newPin !== null },
              })
              select(stockpile.siteId, 'site')
              const pos = newPin
                ? { wx: newPin.wx, wy: newPin.wy }
                : sitePosition(stockpile.siteId)
              if (pos) mapView.flyTo(pos)
              setImportFor(null)
            }}
          />
        )}

        {railImport !== null && war && (
          <RailImportDialog
            initialText={railImport}
            shard={shard}
            warId={war.warId}
            mine={railMine}
            newId={newId}
            onApply={applyRailImport}
            onClose={() => setRailImport(null)}
          />
        )}

        {retarget && run && run.destinationId !== retarget.id && (
          <Dialog
            title="Change the destination?"
            onClose={() => setRetarget(null)}
          >
            <div className="space-y-3 text-sm">
              <p className="text-ink-300">
                Your open run, <span className="text-ink-50">{run.name}</span>,
                delivers to{' '}
                <span className="text-ink-50">{run.destinationLabel}</span>.
                Deliver it to{' '}
                <span className="text-ink-50">{retarget.label}</span> instead?
              </p>
              <p className="text-xs text-ink-400">
                Re-planning keeps the steps you have ticked off and plans the
                rest to the new site.
                {!runSaved && ' A new run closes this one, which is not saved.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => {
                    setRetarget(null)
                    void replan({ destination: retarget })
                  }}
                >
                  Re-plan to {retarget.label}
                </Button>
                <Button
                  onClick={() => {
                    setRetarget(null)
                    closeRun()
                  }}
                >
                  Plan a new run
                </Button>
                <span className="flex-1" />
                <Button variant="ghost" onClick={() => setRetarget(null)}>
                  Keep current plan
                </Button>
              </div>
            </div>
          </Dialog>
        )}

        {tour && <Tour steps={TOUR_STEPS} onClose={closeTour} />}
        {feedbackOpen && (
          <FeedbackDialog onClose={() => setFeedbackOpen(false)} />
        )}
        {creditsOpen && <CreditsDialog onClose={() => setCreditsOpen(false)} />}

        {pinEdit && recipeData && (
          <PinSiteDialog
            data={recipeData}
            site={pinEdit.site}
            isNew={pinEdit.isNew}
            onClose={() => setPinEdit(null)}
            onSave={(site) => {
              void pinnedSiteRepo.upsert(site)
              if (pinEdit.isNew) track({ name: 'site-pinned' })
              select(site.id, 'site')
              setPinEdit(null)
            }}
            onDelete={() => {
              const id = pinEdit.site.id
              void pinnedSiteRepo.remove(id)
              // Stockpiles attached to a deleted site have nowhere to live.
              void stockpileRepo.replaceAll(
                allStockpiles.filter((s) => s.siteId !== id),
              )
              if (selectedId === id) setSelectedId(null)
              setPinEdit(null)
            }}
          />
        )}
      </div>
    </ActionSlotProvider>
  )
}
