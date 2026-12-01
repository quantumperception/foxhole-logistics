// Item picker for the run planner: search, filter by category, and recognise items by
// icon and by what they cost and where they are made.

import { useMemo } from 'react'
import { assetUrl } from '../asset-url'
import { inputClass } from '../ui'
import atlasJson from '#/shared/data/item-icon-atlas.json'
import {
  ITEM_CATEGORIES,
  categoryCounts,
  categoryLabel,
  itemSummary,
} from '#/shared/planner/item-options'
import { buildSearchIndex, searchItems } from '#/shared/planner/item-search'
import { formatDuration } from '#/shared/planner/timing'
import type { ItemCategoryId, ItemOption } from '#/shared/planner/item-options'
import type { ItemIconAtlas } from '#/shared/stockpile/types'

const atlas: ItemIconAtlas = atlasJson

export function ItemIcon(props: {
  icon: number | null
  name: string
  size: number
}) {
  const { icon, size } = props
  const box = {
    width: size,
    height: size,
    flex: 'none',
  }
  if (icon === null) {
    // No art for this item (newer than the icon set): show its initial instead.
    return (
      <span
        aria-hidden="true"
        style={box}
        className="flex items-center justify-center rounded bg-ink-700 text-xs font-semibold text-ink-300"
      >
        {props.name.replace(/[^A-Za-z0-9]/g, '').charAt(0) || '?'}
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      className="rounded bg-ink-800"
      style={{
        ...box,
        backgroundImage: `url(${assetUrl('items/atlas.webp')})`,
        backgroundSize: `${atlas.cols * size}px ${atlas.rows * size}px`,
        backgroundPosition: `-${(icon % atlas.cols) * size}px -${Math.floor(icon / atlas.cols) * size}px`,
      }}
    />
  )
}

const FACTION_TAG: Record<string, { label: string; className: string }> = {
  WARDENS: { label: 'Warden', className: 'bg-warden/40 text-warden-text' },
  COLONIALS: {
    label: 'Colonial',
    className: 'bg-colonial/40 text-colonial-text',
  },
}

function Tags(props: { option: ItemOption }) {
  const { option } = props
  const faction = FACTION_TAG[option.faction] as
    (typeof FACTION_TAG)[string] | undefined
  return (
    <>
      {faction && (
        <span className={`rounded px-1 text-[10px] ${faction.className}`}>
          {faction.label}
        </span>
      )}
      {option.needsFacility && (
        <span
          className="rounded bg-violet-500/20 px-1 text-[10px] text-violet-200"
          title="Made at a player facility: needs a pinned site"
        >
          Facility
        </span>
      )}
    </>
  )
}

export function ItemDetails(props: { option: ItemOption }) {
  const { option } = props
  const madeAt = option.sourceCategory
    ? `${option.source} › ${option.sourceCategory}`
    : option.source
  return (
    <div className="flex gap-2 rounded border border-ink-700 bg-ink-950/60 p-2 text-xs">
      <ItemIcon icon={option.icon} name={option.name} size={48} />
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-semibold text-ink-50">{option.name}</span>
          <Tags option={option} />
        </div>
        <div className="text-ink-400">
          {categoryLabel(option.category)} · made at {madeAt}
        </div>
        {option.description && (
          <div className="text-ink-300">{option.description}</div>
        )}
        <div className="text-ink-400">
          {itemSummary(option)}
          {option.crateSeconds !== null && option.crateSeconds > 0
            ? ` · ${formatDuration(option.crateSeconds)} per crate`
            : ''}
          {option.mpfable ? ' · can be mass produced' : ''}
        </div>
      </div>
    </div>
  )
}

export function ItemPicker(props: {
  options: ReadonlyArray<ItemOption>
  selected: string | null
  onSelect: (name: string) => void
  /** Search text and category chip; kept by the caller so they survive tab switches. */
  query: string
  onQueryChange: (query: string) => void
  category: ItemCategoryId | null
  onCategoryChange: (category: ItemCategoryId | null) => void
}) {
  const { query, category } = props
  const setCategory = props.onCategoryChange

  const counts = useMemo(() => categoryCounts(props.options), [props.options])
  const index = useMemo(() => buildSearchIndex(props.options), [props.options])
  const {
    best,
    groups,
    count: shown,
  } = useMemo(
    () => searchItems(index, query, category),
    [index, query, category],
  )
  const first = best ?? groups.at(0)?.options[0] ?? null

  const row = (option: ItemOption, highlight = false) => {
    const active = option.name === props.selected
    return (
      <button
        key={option.name}
        type="button"
        role="option"
        aria-selected={active}
        title={option.description ?? option.name}
        onClick={() => props.onSelect(option.name)}
        className={`flex w-full items-center gap-2 border-t border-ink-800/70 px-2 py-1 text-left ${
          active
            ? 'bg-khaki-600/25'
            : highlight
              ? 'bg-khaki-600/10 hover:bg-khaki-600/20'
              : 'hover:bg-ink-800/70'
        }`}
      >
        <ItemIcon icon={option.icon} name={option.name} size={32} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            <span className="truncate text-xs font-medium text-ink-100">
              {option.name}
            </span>
            <Tags option={option} />
          </span>
          <span className="block truncate text-[11px] text-ink-400">
            {itemSummary(option)}
          </span>
        </span>
      </button>
    )
  }

  const chip = (id: ItemCategoryId | null, label: string, count: number) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={category === id}
      onClick={() => setCategory(id)}
      className={`rounded border px-1.5 py-0.5 text-[11px] ${
        category === id
          ? 'border-khaki-500 bg-khaki-600/25 text-khaki-100'
          : 'border-ink-700 text-ink-400 hover:text-ink-200'
      }`}
    >
      {label} <span className="opacity-60">{count}</span>
    </button>
  )

  return (
    <div className="space-y-1.5">
      <input
        className={inputClass}
        type="search"
        placeholder="Search: bmats, 7.62, rifle, bandages…"
        aria-label="Search items"
        value={query}
        onChange={(e) => props.onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter picks the best match, so a search can be finished from the keyboard.
          if (e.key === 'Enter' && first) props.onSelect(first.name)
        }}
      />
      <div className="flex flex-wrap gap-1" aria-label="Item categories">
        {chip(null, 'All', props.options.length)}
        {ITEM_CATEGORIES.filter((c) => counts.has(c.id)).map((c) =>
          chip(c.id, c.label, counts.get(c.id) ?? 0),
        )}
      </div>
      <div
        role="listbox"
        aria-label="Items"
        className="max-h-64 overflow-y-auto rounded border border-ink-800 bg-ink-950/40"
      >
        {best && (
          <div role="group" aria-label="Best match">
            <div className="sticky top-0 z-10 bg-khaki-600/30 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-khaki-100 backdrop-blur-sm">
              Best match
            </div>
            {row(best, true)}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.category} role="group" aria-label={group.label}>
            <div className="sticky top-0 z-10 bg-ink-800 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-ink-300">
              {group.label}
            </div>
            {group.options.map((option) => row(option))}
          </div>
        ))}
        {shown === 0 && (
          <div className="px-2 py-3 text-xs text-ink-500">
            No items match. Try fewer words or another category.
          </div>
        )}
      </div>
    </div>
  )
}
