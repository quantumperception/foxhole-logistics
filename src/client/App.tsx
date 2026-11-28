// Client-only application shell: map, side panel, dialogs.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { assetUrl } from './asset-url'
import { snapshotQuery, staticQuery } from './data/queries'
import {
  blockedPointRepo,
  exportBackup,
  importBackup,
  newId,
  pinnedSiteRepo,
  runRepo,
  stockpileRepo,
  useRepository,
} from './data/user-data'
import { DEFAULT_FILTER, FilterPanel } from './filters/FilterPanel'
import { StructureInfo, TEAM_TEXT } from './hover/StructureInfo'
import { overlays, underlays } from './map/overlays'
import WorldMap, { INITIAL_VIEW } from './map/WorldMap'
import { PinSiteDialog } from './pinned/PinSiteDialog'
import { PlannerPanel } from './planner/PlannerPanel'
import { requestPlan } from './planner/planner-client'
import { factionFor, settingsStore, useSettings } from './settings'
import { ImportDialog } from './stockpile/ImportDialog'
import { Button, Notice, SectionTitle } from './ui'
import type { SavedRun } from './data/user-data'
import type { FilterState } from './filters/FilterPanel'
import type { HoverInfo, MapPoint, MapViewState } from './map/WorldMap'
import type { RunCore } from './planner/PlannerPanel'
import type { Faction } from './settings'
import { TEAM_LABELS, applyFilter, flattenSnapshot } from '#/shared/map-model'
import { PINNED_KIND_LABELS } from '#/shared/pinned-site'
import { crateCapacity } from '#/shared/planner/requirements'
import {
  formatAge,
  freshness,
  pickupSources,
  reconcile,
} from '#/shared/stockpile/lifecycle'
import { parseStockpileExport } from '#/shared/stockpile/csv-parser'
import { buildItemIndex } from '#/shared/stockpile/resolve'
import type { MapStructure } from '#/shared/map-model'
import type { PinnedSite } from '#/shared/pinned-site'
import type { PlanRequest } from '#/shared/planner/plan-entry'
import type { PlanSite } from '#/shared/planner/plan-run'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { PickupSource } from '#/shared/planner/requirements'
import type { Reconciled } from '#/shared/stockpile/lifecycle'
import type { ItemNameRow } from '#/shared/stockpile/types'

/** World-unit radius a blocked point removes from the road network (~65 m). */
const BLOCK_RADIUS = 30
const ON_HAND = '__onhand'

type Tab = 'site' | 'plan' | 'data'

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

function FactionPicker(props: { warId: string; faction: Faction | null }) {
  return (
    <div className="flex items-center gap-1">
      {(['WARDENS', 'COLONIALS'] as const).map((f) => (
        <button
          key={f}
          type="button"
          aria-pressed={props.faction === f}
          onClick={() => settingsStore.setFaction(props.warId, f)}
          className={`rounded border px-2 py-1 text-xs ${
            props.faction === f
              ? `border-zinc-500 bg-zinc-700 ${TEAM_TEXT[f]}`
              : 'border-zinc-700 text-zinc-500 hover:text-zinc-300'
          }`}
        >
          {TEAM_LABELS[f]}
        </button>
      ))}
    </div>
  )
}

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
          <span
            className={age === 'fresh' ? 'text-zinc-400' : 'text-amber-300'}
          >
            · imported {formatAge(sp.importedAt, props.now)}
            {age === 'expired' ? ' (too old for planning)' : ''}
          </span>
        </div>
        {props.onDelete && (
          <button
            type="button"
            className="text-zinc-500 hover:text-red-300"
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
        className={`mt-1 text-zinc-200 ${state === 'invalidated' ? 'line-through opacity-60' : ''}`}
      >
        {shown.map((i) => (
          <li
            key={`${i.name}-${i.crated}`}
            className="flex justify-between gap-2"
          >
            <span className="truncate">{i.name}</span>
            <span className="shrink-0 tabular-nums text-zinc-400">
              {i.quantity.toLocaleString('en-US')}
              {i.crated ? ' cr' : ''}
            </span>
          </li>
        ))}
      </ul>
      {shown.length < sp.items.length && (
        <div className="text-zinc-500">
          +{sp.items.length - shown.length} more item types
        </div>
      )}
    </div>
  )
}

export default function App() {
  const snapshot = useQuery(snapshotQuery)
  const statics = useQuery(staticQuery)
  const settings = useSettings()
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

  const [tab, setTab] = useState<Tab>('site')
  const [filter, setFilter] = useState<FilterState>(DEFAULT_FILTER)
  const [viewState, setViewState] = useState<MapViewState>(INITIAL_VIEW)
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [start, setStart] = useState<{ wx: number; wy: number } | null>(null)
  const [menu, setMenu] = useState<MapPoint | null>(null)
  const [importFor, setImportFor] = useState<{
    site: { id: string; label: string } | null
    text: string
  } | null>(null)
  const [pinEdit, setPinEdit] = useState<{
    site: PinnedSite
    isNew: boolean
  } | null>(null)
  const [run, setRun] = useState<SavedRun | null>(null)
  const [busy, setBusy] = useState(false)
  const [planError, setPlanError] = useState<string | null>(null)
  const [highlightStep, setHighlightStep] = useState<number | null>(null)
  const [dataMessage, setDataMessage] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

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
      if (parseStockpileExport(text).ok) setImportFor({ site: null, text })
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
      })),
      pickups: stock.sources,
      onHand,
      agingStockpiles: stock.aging,
    }
  }

  const runName = (core: RunCore): string => {
    if (core.goal.kind === 'vehicle') return core.goal.vehicle
    const [first, ...rest] = core.goal.items
    const head = `${first.crates} crate${first.crates === 1 ? '' : 's'} of ${first.item}`
    return rest.length > 0 ? `${head} + ${rest.length} more` : head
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
        options: request.options,
        plan,
        done: [],
      })
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Planning failed.')
    } finally {
      setBusy(false)
    }
  }

  const replan = async () => {
    if (!run) return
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
    const request = buildRequest(
      {
        goal: run.goal,
        transportName: run.transportName,
        craftFromScratch: run.options.craftFromScratch,
        stockOnly: run.options.stockOnly ?? false,
        // Runs saved before deadlines existed have none.
        deadlineMin: run.options.deadlineSec
          ? run.options.deadlineSec / 60
          : null,
      },
      run.destinationId,
      startAt,
      startAt ? onHand : [],
    )
    if (!request) return
    setBusy(true)
    setPlanError(null)
    try {
      const plan = await requestPlan(request)
      const next: SavedRun = {
        ...run,
        plan,
        start: startAt,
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

  const runSaved = run !== null && allRuns.some((r) => r.id === run.id)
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
  const overlayLayers = useMemo(
    () =>
      overlays({
        plan: run?.plan ?? null,
        done: doneSet,
        highlightStep,
        pinnedSites: pinned,
        blockedPoints: blocked,
        blockedRadius: BLOCK_RADIUS,
        start: run ? run.start : start,
        selectedId,
      }),
    [run, doneSet, highlightStep, pinned, blocked, start, selectedId],
  )

  const blockNear = menu
    ? blocked.find(
        (b) => Math.hypot(b.wx - menu.wx, b.wy - menu.wy) <= BLOCK_RADIUS * 1.5,
      )
    : undefined

  const downloadBackup = () => {
    const blob = new Blob([exportBackup()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `foxhole-logistics-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const tabButton = (id: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`flex-1 border-b-2 px-2 py-1.5 text-xs font-medium ${
        tab === id
          ? 'border-sky-400 text-zinc-50'
          : 'border-transparent text-zinc-400 hover:text-zinc-200'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900">
        <header className="space-y-2 p-4 pb-2">
          <div>
            <h1 className="text-lg font-semibold">Foxhole Logistics</h1>
            <div className="text-xs text-zinc-400">
              {war
                ? `War ${war.warNumber} · ${all.length} structures`
                : 'Waiting for war data'}
            </div>
          </div>
          {war && (
            <div className="space-y-1">
              <FactionPicker warId={war.warId} faction={faction} />
              {!faction && (
                <div className="text-xs text-amber-300">
                  Pick your side to plan runs and avoid enemy ground.
                </div>
              )}
            </div>
          )}
        </header>
        <div role="tablist" className="flex border-b border-zinc-800 px-2">
          {tabButton('site', 'Map')}
          {tabButton('plan', run ? 'Run ●' : 'Plan a run')}
          {tabButton('data', 'My data')}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {tab === 'site' && (
            <>
              <section className="space-y-1">
                <SectionTitle>Show</SectionTitle>
                <FilterPanel filter={filter} onChange={setFilter} />
              </section>
              <section className="space-y-2">
                <SectionTitle>Selected</SectionTitle>
                {selectedStructure && (
                  <StructureInfo
                    structure={selectedStructure}
                    regionStructures={
                      byRegion.get(selectedStructure.region) ?? []
                    }
                  />
                )}
                {selectedPin && (
                  <div className="space-y-1 text-sm">
                    <div className="font-semibold text-zinc-50">
                      {selectedPin.name}
                    </div>
                    <div className="text-zinc-400">
                      Pinned site · {PINNED_KIND_LABELS[selectedPin.kind]}
                    </div>
                    {selectedPin.capabilities.length > 0 && (
                      <div className="text-xs text-zinc-300">
                        {selectedPin.capabilities
                          .map((c) => c.replace('/', ' › '))
                          .join(', ')}
                      </div>
                    )}
                  </div>
                )}
                {!selectedId && (
                  <div className="text-sm text-zinc-500">
                    Click a structure or pinned site to see its details.
                    Right-click the map for more actions.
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
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => setTab('plan')}>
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
                onReplan={() => void replan()}
                onCloseRun={() => {
                  setRun(null)
                  setPlanError(null)
                  setHighlightStep(null)
                }}
                onHighlight={setHighlightStep}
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
                <div className="text-xs text-zinc-400">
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
                  <div className="text-xs text-zinc-500">
                    No saved runs this war.
                  </div>
                )}
                {runs.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/60 px-2 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      className="min-w-0 text-left hover:text-sky-300"
                      onClick={() => {
                        setRun(r)
                        setTab('plan')
                      }}
                    >
                      <div className="truncate font-medium">{r.name}</div>
                      <div className="truncate text-zinc-500">
                        To {r.destinationLabel} · {r.done.length}/
                        {r.plan.steps.length} steps done
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete run ${r.name}`}
                      className="text-zinc-500 hover:text-red-300"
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
                <SectionTitle>Backup</SectionTitle>
                <div className="text-xs text-zinc-400">
                  Your stockpiles, pinned sites, blocked roads and runs are
                  stored only in this browser.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={downloadBackup}>Download backup</Button>
                  <label className="cursor-pointer rounded border border-zinc-600 bg-zinc-800 px-2.5 py-1 text-xs font-medium hover:bg-zinc-700">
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

        <footer className="border-t border-zinc-800 p-3 text-[11px] leading-snug text-zinc-500">
          Map data and art © Siege Camp, from the Foxhole War API (
          <a
            className="underline"
            href="https://creativecommons.org/licenses/by-nc/4.0/"
          >
            CC BY-NC 4.0
          </a>
          ). Recipes from foxhole.wiki.gg (
          <a
            className="underline"
            href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
          >
            CC BY-NC-SA 4.0
          </a>
          ). Item icons © Siege Camp, used as fair use. Unofficial,
          non-commercial fan tool.{' '}
          <a className="underline" href={assetUrl('ATTRIBUTION.txt')}>
            Attribution
          </a>
          {' · '}
          <a className="underline" href={assetUrl('THIRD_PARTY_NOTICES.txt')}>
            Notices
          </a>
        </footer>
      </aside>

      <main className="relative min-w-0 flex-1" onClick={() => setMenu(null)}>
        <WorldMap
          structures={visible}
          staticData={statics.data}
          staleRegions={staleRegions}
          selectedId={selectedId}
          viewState={viewState}
          onViewStateChange={(v) => {
            setViewState(v)
            setMenu(null)
          }}
          onHover={setHover}
          onSelect={(id) => {
            setSelectedId(id)
            if (id) setTab((t) => (t === 'data' ? 'site' : t))
          }}
          onContextMenu={setMenu}
          underlayLayers={underlayLayers}
          overlayLayers={overlayLayers}
        />

        {snapshot.isError && !snapshot.data && (
          <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded border border-red-500/40 bg-red-950/90 px-3 py-2 text-sm text-red-100">
            Live data is unavailable right now. The map will fill in when the
            War API responds.
          </div>
        )}
        {snapshot.data?.status === 'degraded' && (
          <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded border border-orange-500/40 bg-orange-950/90 px-3 py-2 text-sm text-orange-100">
            {staleRegions.size} region{staleRegions.size === 1 ? '' : 's'} could
            not be refreshed and show older data.
          </div>
        )}
        {snapshot.isPending && (
          <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded bg-zinc-900/90 px-3 py-2 text-sm text-zinc-300">
            Loading live map data…
          </div>
        )}

        {hover && !menu && (
          <div
            className="pointer-events-none absolute z-10 w-64 space-y-2 rounded border border-zinc-700 bg-zinc-900/95 p-3 shadow-xl"
            style={{ left: hover.x + 14, top: hover.y + 14 }}
          >
            <StructureInfo
              structure={hover.structure}
              regionStructures={byRegion.get(hover.structure.region) ?? []}
            />
            {(stockpilesBySite.get(hover.structure.key) ?? []).map((entry) => (
              <StockpileCard
                key={entry.stockpile.id}
                entry={entry}
                now={now}
                freshHours={settings.stockpileFreshHours}
                maxHours={settings.stockpileMaxHours}
                compact
              />
            ))}
          </div>
        )}

        {menu && (
          <div
            role="menu"
            className="absolute z-20 w-52 overflow-hidden rounded border border-zinc-700 bg-zinc-900 text-sm shadow-xl"
            style={{ left: menu.x, top: menu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            {[
              {
                label: 'Start my run here',
                run: () => setStart({ wx: menu.wx, wy: menu.wy }),
              },
              {
                label: 'Pin a site here',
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
              blockNear
                ? {
                    label: 'Remove road block',
                    run: () => void blockedPointRepo.remove(blockNear.id),
                  }
                : {
                    label: 'Block the road here',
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
                className="block w-full px-3 py-2 text-left hover:bg-zinc-800 disabled:text-zinc-600"
                onClick={() => {
                  item.run()
                  setMenu(null)
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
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
            setSelectedId(stockpile.siteId)
            const pos = newPin
              ? { wx: newPin.wx, wy: newPin.wy }
              : sitePosition(stockpile.siteId)
            if (pos) {
              setViewState((v) => ({
                target: [pos.wx, pos.wy, 0],
                zoom: Math.max(v.zoom, -1),
              }))
            }
            setTab('site')
            setImportFor(null)
          }}
        />
      )}

      {pinEdit && recipeData && (
        <PinSiteDialog
          data={recipeData}
          site={pinEdit.site}
          isNew={pinEdit.isNew}
          onClose={() => setPinEdit(null)}
          onSave={(site) => {
            void pinnedSiteRepo.upsert(site)
            setSelectedId(site.id)
            setTab('site')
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
  )
}
