// The war at the top of the sidebar: one line and the victory bar, with shard, casualties
// and the war phase behind a chevron. The faction picker stays prominent until a side is
// picked, then shrinks to a pill.

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { TEAM_BG, TEAM_TEXT } from '../hover/StructureInfo'
import { settingsStore } from '../settings'
import { inputClass } from '../ui'
import { uiPrefsStore, useUiPref } from '../ui-prefs'
import { WarStatus } from '../WarStatus'
import { TEAM_LABELS } from '#/shared/map-model'
import { SHARDS, shardById } from '#/shared/live/shards'
import type { Faction } from '../settings'
import type { ShardId } from '#/shared/live/shards'
import type { RegionSnapshot, WarSummary } from '#/shared/snapshot-types'
import type { TeamCounts } from '#/shared/war-status'

function FactionPicker(props: {
  warId: string
  faction: Faction | null
  onPicked?: () => void
}) {
  return (
    <div
      className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-ink-700 bg-ink-700"
      aria-label="Your side"
    >
      {(['WARDENS', 'COLONIALS'] as const).map((f) => {
        const active = props.faction === f
        return (
          <button
            key={f}
            type="button"
            aria-pressed={active}
            onClick={() => {
              settingsStore.setFaction(props.warId, f)
              props.onPicked?.()
            }}
            className={`flex items-center justify-center gap-1.5 py-1 font-display text-xs font-semibold uppercase tracking-wider ${
              active
                ? `${TEAM_BG[f]} text-ink-50`
                : `bg-ink-900 opacity-70 hover:bg-ink-800 hover:opacity-100 ${TEAM_TEXT[f]}`
            }`}
          >
            {active && <span aria-hidden="true">✓</span>}
            {TEAM_LABELS[f]}
          </button>
        )
      })}
    </div>
  )
}

function ShardPicker(props: {
  shard: ShardId
  onChange: (shard: ShardId) => void
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-ink-400">
      <span className="shrink-0">Shard</span>
      <select
        className={`${inputClass} !py-0.5`}
        value={props.shard}
        onChange={(e) => props.onChange(e.target.value as ShardId)}
      >
        {SHARDS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label} ({s.detail})
          </option>
        ))}
      </select>
    </label>
  )
}

export function WarStrip(props: {
  shard: ShardId
  onShardChange: (shard: ShardId) => void
  war: WarSummary | null
  regions: ReadonlyArray<RegionSnapshot>
  victoryTowns: TeamCounts
  generatedAt: number
  now: number
  faction: Faction | null
}) {
  const open = useUiPref('warDetailsOpen')
  const [changingSide, setChangingSide] = useState(false)
  const { war, faction } = props
  const shardPicker = (
    <ShardPicker shard={props.shard} onChange={props.onShardChange} />
  )

  if (!war) {
    // No war data: the shard picker stays in reach, since another shard may be up.
    return (
      <div className="space-y-2">
        <div className="text-xs text-ink-400">Waiting for war data…</div>
        {shardPicker}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <WarStatus
        war={war}
        regions={props.regions}
        victoryTowns={props.victoryTowns}
        generatedAt={props.generatedAt}
        now={props.now}
        shardLabel={shardById(props.shard).label}
        open={open}
        onToggle={() => uiPrefsStore.patch({ warDetailsOpen: !open })}
        details={shardPicker}
      />
      <div data-tour="faction">
        {faction && !changingSide ? (
          <button
            type="button"
            title="Change your side"
            onClick={() => setChangingSide(true)}
            className="group flex items-center gap-1.5 text-xs text-ink-400 hover:text-ink-200"
          >
            Playing
            <span
              className={`font-display font-semibold uppercase tracking-wider ${TEAM_TEXT[faction]}`}
            >
              {TEAM_LABELS[faction]}
            </span>
            <Pencil
              aria-hidden="true"
              className="size-3 opacity-50 group-hover:opacity-100"
            />
          </button>
        ) : (
          <div className="space-y-1">
            <FactionPicker
              warId={war.warId}
              faction={faction}
              onPicked={() => setChangingSide(false)}
            />
            {!faction && (
              <div className="text-xs text-amber-300">
                Pick your side to plan runs and avoid enemy ground.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
