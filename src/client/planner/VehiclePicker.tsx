// Vehicle picker for the run planner: the item picker's search, categories and icons, with
// the details that tell vehicles apart (class, cost, speed, whether it rides a train).

import { useMemo } from 'react'
import { ItemIcon, OptionPicker, Tags } from './ItemPicker'
import { formatDuration } from '#/shared/planner/timing'
import {
  buildVehicleSearchIndex,
  vehicleCategoryLabel,
  vehicleStats,
  vehicleSummary,
} from '#/shared/planner/vehicle-options'
import type {
  VehicleCategoryId,
  VehicleOption,
} from '#/shared/planner/vehicle-options'

function UpgradeTag(props: { option: VehicleOption }) {
  if (!props.option.upgradeOf) return null
  return (
    <span
      className="rounded bg-sky-500/20 px-1 text-[10px] text-sky-200"
      title={`Built by upgrading a ${props.option.upgradeOf}`}
    >
      Upgrade
    </span>
  )
}

export function VehicleDetails(props: { option: VehicleOption }) {
  const { option } = props
  const madeAt = option.sourceCategory
    ? `${option.source} › ${option.sourceCategory}`
    : option.source
  const cost = option.cost
    .map((c) => `${c.qty.toLocaleString('en-US')} ${c.item}`)
    .join(' · ')
  const stats = vehicleStats(option)
  return (
    <div
      className="flex gap-2 rounded border border-ink-700 bg-ink-950/60 p-2 text-xs"
      title={option.description ?? undefined}
    >
      <ItemIcon icon={option.icon} name={option.name} size={48} />
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-semibold text-ink-50">{option.name}</span>
          <Tags option={option} />
          <UpgradeTag option={option} />
        </div>
        <div className="text-ink-400">
          {option.type ?? vehicleCategoryLabel(option.category)} · made at{' '}
          {madeAt}
        </div>
        <div className="text-ink-400">
          {option.upgradeOf ? `Upgrades a ${option.upgradeOf} with ` : ''}
          {cost}
          {option.buildSeconds !== null && option.buildSeconds > 0
            ? ` · ${formatDuration(option.buildSeconds)} to build`
            : ''}
          {option.mpfable ? ' · can be mass produced' : ''}
        </div>
        {stats && <div className="text-ink-400">{stats}</div>}
      </div>
    </div>
  )
}

export function VehiclePicker(props: {
  options: ReadonlyArray<VehicleOption>
  selected: string | null
  onSelect: (name: string) => void
  query: string
  onQueryChange: (query: string) => void
  category: VehicleCategoryId | null
  onCategoryChange: (category: VehicleCategoryId | null) => void
}) {
  const index = useMemo(
    () => buildVehicleSearchIndex(props.options),
    [props.options],
  )
  return (
    <OptionPicker
      {...props}
      index={index}
      summary={vehicleSummary}
      noun="vehicles"
      placeholder="Search: hauler, truck, luv, half-track…"
      extraTags={(option) => <UpgradeTag option={option} />}
    />
  )
}
