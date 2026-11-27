// Run planner: what to deliver, with what, and the resulting step list.

import { useMemo, useState } from 'react'
import { settingsStore, useSettings } from '../settings'
import { Button, Notice, SectionTitle, inputClass } from '../ui'
import { ItemDetails, ItemIcon, ItemPicker } from './ItemPicker'
import type { SavedRun } from '../data/user-data'
import { buildItemOptions } from '#/shared/planner/item-options'
import { transportOptions } from '#/shared/planner/plan-entry'
import { formatDistance, formatDuration } from '#/shared/planner/timing'
import type { PlanResponse } from '#/shared/planner/plan-entry'
import type { RecipeData } from '#/shared/planner/recipe-types'
import type { Faction, RunGoal } from '#/shared/planner/requirements'
import type { GatherMethod } from '#/shared/planner/timing'
import type { ItemNameRow } from '#/shared/stockpile/types'

export interface RunCore {
  goal: RunGoal
  transportName: string
  craftFromScratch: boolean
  /** Only move goods that already exist: no gathering or production. */
  stockOnly: boolean
  /** Minutes until the goods are needed, or null for no deadline. */
  deadlineMin: number | null
}

interface Props {
  data: RecipeData
  /** Item names, categories, descriptions and icons. */
  catalog: ReadonlyArray<ItemNameRow>
  faction: Faction
  destinationLabel: string | null
  hasStart: boolean
  onClearStart: () => void
  busy: boolean
  error: string | null
  onPlan: (core: RunCore) => void
  run: SavedRun | null
  runSaved: boolean
  onToggleStep: (taskId: string) => void
  onSaveRun: () => void
  onReplan: () => void
  onCloseRun: () => void
  onHighlight: (stepIndex: number | null) => void
}

const factionOk = (f: string, faction: Faction) => f === 'BOTH' || f === faction

function Toggle(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  )
}

function Totals(props: { plan: PlanResponse }) {
  const t = props.plan.totals
  const saved = props.plan.sequentialActiveSec - t.activeSec
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
      <div className="text-zinc-400">Active time</div>
      <div className="text-right font-semibold text-zinc-50">
        {formatDuration(t.activeSec)}
      </div>
      {t.phases > 1 && (
        <>
          <div className="text-zinc-400">Elapsed, with waits</div>
          <div className="text-right text-zinc-200">
            {formatDuration(t.elapsedSec)}
          </div>
        </>
      )}
      <div className="text-zinc-400">Driving</div>
      <div className="text-right text-zinc-200">
        {formatDuration(t.travelSec)} · {formatDistance(t.metres)}
      </div>
      <div className="text-zinc-400">Gathering and loading</div>
      <div className="text-right text-zinc-200">
        {formatDuration(t.workSec)}
      </div>
      <div className="text-zinc-400">Waiting on timers</div>
      <div className="text-right text-zinc-200">
        {formatDuration(t.waitSec)}
      </div>
      <div className="text-zinc-400">Transport</div>
      <div className="text-right text-zinc-200">
        {props.plan.transport.name} ({props.plan.transport.slots} slots)
      </div>
      {saved > 1 && (
        <div className="col-span-2 text-emerald-300">
          Working during timers saves {formatDuration(saved)}.
        </div>
      )}
    </div>
  )
}

function DeadlineNotice(props: { plan: PlanResponse }) {
  const d = props.plan.deadline
  if (!d) return null
  if (d.met) {
    return (
      <Notice tone="info">
        Fits your deadline: {formatDuration(d.elapsedSec)} of{' '}
        {formatDuration(d.limitSec)}.
      </Notice>
    )
  }
  return (
    <Notice tone="warn">
      {props.plan.complete
        ? `Misses your ${formatDuration(d.limitSec)} deadline by ${formatDuration(d.overBySec)} (${formatDuration(d.elapsedSec)} in total).`
        : `Cannot be done within ${formatDuration(d.limitSec)}.`}
      {d.productionItems.length > 0 && (
        <div className="mt-1">
          Not available from stock, so it has to be made:{' '}
          {d.productionItems.join(', ')}. Import stockpiles that hold these, or
          ask for a smaller or different delivery.
        </div>
      )}
    </Notice>
  )
}

function StepList(props: {
  run: SavedRun
  onToggle: (taskId: string) => void
  onHighlight: (stepIndex: number | null) => void
}) {
  const { plan } = props.run
  const done = new Set(props.run.done)
  const legByStep = new Map(plan.legs.map((l) => [l.toStep, l]))
  return (
    <ol className="space-y-1">
      {plan.steps.map((step, i) => {
        const leg = legByStep.get(i)
        const isDone = done.has(step.taskId)
        const timing = [
          step.workSec > 0 ? `${formatDuration(step.workSec)} work` : '',
          step.waitSec > 0 && !step.phaseBreak
            ? `${formatDuration(step.waitSec)} wait`
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <li key={`${step.taskId}-${step.action}`}>
            {leg && (
              <div className="py-0.5 pl-7 text-[11px] text-zinc-500">
                ↓ {formatDistance(leg.metres)} · {formatDuration(leg.travelSec)}
                {leg.loads > 1 ? ` · ${leg.loads} loads` : ''}
                {leg.approximate ? ' · estimate, no road data' : ''}
                {leg.sea
                  ? ` · by sea: ${leg.sea.fromPort} → ${leg.sea.toPort}${
                      leg.sea.loads > 1 ? `, ${leg.sea.loads} ship loads` : ''
                    }`
                  : ''}
              </div>
            )}
            <label
              onMouseEnter={() => props.onHighlight(i)}
              onMouseLeave={() => props.onHighlight(null)}
              className={`flex cursor-pointer gap-2 rounded border px-2 py-1.5 text-xs ${
                step.siteId === null
                  ? 'border-amber-500/40 bg-amber-950/30'
                  : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-600'
              }`}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={isDone}
                onChange={() => props.onToggle(step.taskId)}
                aria-label={`Step ${i + 1} done`}
              />
              <div className={`min-w-0 ${isDone ? 'opacity-50' : ''}`}>
                <div className="font-medium text-zinc-100">
                  {i + 1}. {step.title}
                </div>
                <div className="text-zinc-400">
                  {step.siteId === null ? 'Needs: ' : 'At '}
                  {step.siteLabel}
                </div>
                {step.detail && (
                  <div className="text-zinc-500">{step.detail}</div>
                )}
                {timing && (
                  <div className="text-zinc-500">
                    {timing}
                    {step.estimate ? ' (estimate)' : ''}
                  </div>
                )}
              </div>
            </label>
            {step.phaseBreak && (
              <div className="my-1 rounded border border-dashed border-violet-500/50 px-2 py-1 text-[11px] text-violet-200">
                Phase break: the order takes {formatDuration(step.waitSec)}.
                Come back and continue from here.
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function PlannerPanel(props: Props) {
  const { data, faction } = props
  const settings = useSettings()
  const [mode, setMode] = useState<'supplies' | 'vehicle'>('supplies')
  const [items, setItems] = useState<Array<{ item: string; crates: number }>>(
    [],
  )
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [cratesInput, setCratesInput] = useState('10')
  const [vehicle, setVehicle] = useState('')
  const [transportName, setTransportName] = useState('')
  const [craftFromScratch, setCraftFromScratch] = useState(false)
  const [stockOnly, setStockOnly] = useState(false)
  const [deadlineInput, setDeadlineInput] = useState('')
  const deadlineMin = Number(deadlineInput) > 0 ? Number(deadlineInput) : null

  const itemOptions = useMemo(
    () => buildItemOptions(data, props.catalog, faction),
    [data, props.catalog, faction],
  )
  const optionByName = useMemo(
    () => new Map(itemOptions.map((o) => [o.name, o])),
    [itemOptions],
  )
  const selectedOption = selectedItem
    ? (optionByName.get(selectedItem) ?? null)
    : null
  const vehicles = useMemo(() => {
    const buildable = new Set(
      data.recipes
        .filter((r) => factionOk(r.faction, faction))
        .map((r) => r.output),
    )
    return data.vehicles
      .filter((v) => factionOk(v.faction, faction) && buildable.has(v.name))
      .map((v) => v.name)
      .sort((a, b) => a.localeCompare(b))
  }, [data, faction])
  const transports = useMemo(
    () => transportOptions(data, faction),
    [data, faction],
  )
  const transport = transports.some((t) => t.name === transportName)
    ? transportName
    : (transports[0]?.name ?? '')

  const addItem = () => {
    const crates = Math.floor(Number(cratesInput))
    if (!selectedOption || !(crates > 0)) return
    const item = selectedOption.name
    setItems((prev) => {
      const rest = prev.filter((p) => p.item !== item)
      const existing = prev.find((p) => p.item === item)
      return [...rest, { item, crates: crates + (existing?.crates ?? 0) }]
    })
  }

  const goal: RunGoal | null =
    mode === 'vehicle'
      ? vehicle
        ? { kind: 'vehicle', vehicle }
        : null
      : items.length > 0
        ? { kind: 'supplies', items }
        : null
  const blocker = !props.destinationLabel
    ? 'Select a base or pinned site on the map as the destination.'
    : !goal
      ? mode === 'vehicle'
        ? 'Choose a vehicle to deliver.'
        : 'Add at least one item to deliver.'
      : null

  if (props.run) {
    const { run } = props
    const { plan } = run
    return (
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-zinc-50">{run.name}</div>
            <div className="text-xs text-zinc-400">
              To {run.destinationLabel}
              {plan.usedStockpiles ? ' · uses your stockpiles' : ''}
            </div>
          </div>
          <Button onClick={props.onCloseRun}>Close</Button>
        </div>
        {!plan.complete && (
          <Notice tone="warn">
            This plan is incomplete:
            <ul className="mt-1 list-disc pl-4">
              {plan.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Notice>
        )}
        <DeadlineNotice plan={plan} />
        <Totals plan={plan} />
        {!plan.hasRoads && (
          <Notice tone="info">
            No road data is installed, so every leg is a straight-line estimate.
          </Notice>
        )}
        <StepList
          run={run}
          onToggle={props.onToggleStep}
          onHighlight={props.onHighlight}
        />
        {plan.warnings.length > 0 && (
          <Notice tone="info">
            <ul className="list-disc pl-4">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Notice>
        )}
        {props.error && <Notice tone="error">{props.error}</Notice>}
        <div className="flex flex-wrap gap-2">
          {!props.runSaved && (
            <Button variant="primary" onClick={props.onSaveRun}>
              Save run
            </Button>
          )}
          <Button
            onClick={props.onReplan}
            disabled={props.busy}
            title="Plan the steps that are not ticked off, from the current map"
          >
            {props.busy ? 'Planning…' : 'Re-plan remaining steps'}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="text-xs text-zinc-300">
        <span className="text-zinc-500">Deliver to: </span>
        {props.destinationLabel ?? 'nothing selected'}
      </div>
      <div className="flex gap-1">
        {(['supplies', 'vehicle'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={`flex-1 rounded border px-2 py-1 text-xs ${
              mode === m
                ? 'border-zinc-500 bg-zinc-700 text-zinc-50'
                : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {m === 'supplies' ? 'Supplies' : 'Vehicle'}
          </button>
        ))}
      </div>

      {mode === 'supplies' ? (
        <div className="space-y-2">
          <ItemPicker
            options={itemOptions}
            selected={selectedItem}
            onSelect={setSelectedItem}
          />
          {selectedOption ? (
            <ItemDetails option={selectedOption} />
          ) : (
            <div className="text-xs text-zinc-500">
              Pick an item above to see what it is and what it costs.
            </div>
          )}
          <div className="flex items-center gap-1">
            <label className="flex flex-1 items-center gap-2 text-xs text-zinc-300">
              Crates
              <input
                className={`${inputClass} !w-20`}
                type="number"
                min={1}
                aria-label="Crates"
                value={cratesInput}
                onChange={(e) => setCratesInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addItem()}
              />
            </label>
            <Button onClick={addItem} disabled={!selectedOption}>
              Add to run
            </Button>
          </div>
          {items.length > 0 && (
            <ul className="space-y-1">
              {items.map((it) => (
                <li
                  key={it.item}
                  className="flex items-center justify-between rounded bg-zinc-950/60 px-2 py-1 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ItemIcon
                      icon={optionByName.get(it.item)?.icon ?? null}
                      name={it.item}
                      size={24}
                    />
                    <span className="truncate">
                      {it.crates} crate{it.crates === 1 ? '' : 's'} · {it.item}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${it.item}`}
                    className="text-zinc-500 hover:text-red-300"
                    onClick={() =>
                      setItems((prev) => prev.filter((p) => p.item !== it.item))
                    }
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <select
          className={inputClass}
          aria-label="Vehicle"
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value)}
        >
          <option value="">Choose a vehicle…</option>
          {vehicles.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      )}

      <div className="space-y-1">
        <SectionTitle>Hauled with</SectionTitle>
        <select
          className={inputClass}
          aria-label="Transport"
          value={transport}
          onChange={(e) => setTransportName(e.target.value)}
        >
          {transports.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} ({t.slots} slots)
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <SectionTitle>Options</SectionTitle>
        <label className="flex items-center gap-2 text-xs text-zinc-300">
          Gather with
          <select
            className={`${inputClass} !w-auto`}
            value={settings.gatherMethod}
            onChange={(e) =>
              settingsStore.patch({
                gatherMethod: e.target.value as GatherMethod,
              })
            }
          >
            <option value="hammer">Hammer</option>
            <option value="sledgehammer">Sledgehammer</option>
            <option value="harvester">Harvester</option>
          </select>
        </label>
        <Toggle
          label="Avoid enemy-held roads"
          checked={settings.safeRoutesOnly}
          onChange={(v) => settingsStore.patch({ safeRoutesOnly: v })}
        />
        <label className="flex items-center gap-2 text-xs text-zinc-300">
          Needed within
          <input
            className={`${inputClass} !w-20`}
            type="number"
            min={1}
            placeholder="min"
            aria-label="Deadline in minutes"
            value={deadlineInput}
            onChange={(e) => setDeadlineInput(e.target.value)}
          />
          minutes (real time)
        </label>
        <Toggle
          label="Stock only: move existing goods, no gathering or production"
          checked={stockOnly}
          onChange={setStockOnly}
        />
        <Toggle
          label="Craft from scratch (ignore my stockpiles)"
          checked={craftFromScratch && !stockOnly}
          onChange={setCraftFromScratch}
        />
        <Toggle
          label="Allow Mass Production Factory orders"
          checked={settings.allowMpf}
          onChange={(v) => settingsStore.patch({ allowMpf: v })}
        />
        <Toggle
          label="Allow mines (stock not guaranteed)"
          checked={settings.allowMines}
          onChange={(v) => settingsStore.patch({ allowMines: v })}
        />
      </div>

      <div className="text-xs text-zinc-400">
        {props.hasStart ? (
          <span>
            Starting from your marked position.{' '}
            <button
              type="button"
              className="underline hover:text-zinc-200"
              onClick={props.onClearStart}
            >
              Clear
            </button>
          </span>
        ) : (
          'Right-click the map to set where you start, pin a site or block a road.'
        )}
      </div>

      {props.error && <Notice tone="error">{props.error}</Notice>}
      {blocker && <Notice tone="info">{blocker}</Notice>}
      <Button
        variant="primary"
        disabled={blocker !== null || props.busy}
        onClick={() =>
          goal &&
          props.onPlan({
            goal,
            transportName: transport,
            craftFromScratch: craftFromScratch && !stockOnly,
            stockOnly,
            deadlineMin,
          })
        }
      >
        {props.busy ? 'Planning…' : 'Plan run'}
      </Button>
    </div>
  )
}
