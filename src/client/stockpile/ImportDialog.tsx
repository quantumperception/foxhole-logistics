// Paste a stockpile export from the game, preview it, and attach it to a site.

import { useMemo, useState } from 'react'
import { newId } from '../data/user-data'
import { Button, Dialog, Notice, inputClass } from '../ui'
import { toWorld } from '#/shared/hex-layout'
import { TEAM_LABELS } from '#/shared/map-model'
import { parseStockpileExport } from '#/shared/stockpile/csv-parser'
import {
  exportRegion,
  matchStructure,
  resolveItems,
} from '#/shared/stockpile/resolve'
import { anchorOf } from '#/shared/structure-key'
import type { MapStructure } from '#/shared/map-model'
import type { PinnedSite } from '#/shared/pinned-site'
import type { ItemIndex } from '#/shared/stockpile/resolve'
import type { Stockpile } from '#/shared/stockpile/types'
import type { TeamId } from '#/shared/warapi-types'

interface Props {
  shard: string
  warId: string
  faction: Exclude<TeamId, 'NONE'> | null
  structures: ReadonlyArray<MapStructure>
  pinnedSites: ReadonlyArray<PinnedSite>
  itemIndex: ItemIndex
  /** Site the dialog was opened from, if any. */
  openedFor: { id: string; label: string } | null
  /** Text already pasted elsewhere on the page. */
  initialText?: string
  onSave: (stockpile: Stockpile, newPinnedSite: PinnedSite | null) => void
  onClose: () => void
}

const SAMPLE =
  'Terminus - Rising Loom - Seaport - Public - X: 0.4577449 Y: 0.6644695,2026.06.23-16.30.38'

export function ImportDialog(props: Props) {
  const [text, setText] = useState(props.initialText ?? '')
  const [confirmedNear, setConfirmedNear] = useState(false)
  const [createPin, setCreatePin] = useState(false)

  const parsed = useMemo(
    () => (text.trim() === '' ? null : parseStockpileExport(text)),
    [text],
  )
  const ok = parsed?.ok ? parsed : null
  const items = useMemo(
    () => (ok ? resolveItems(ok.rows, props.itemIndex) : []),
    [ok, props.itemIndex],
  )
  const match = useMemo(
    () => (ok ? matchStructure(ok.header, props.structures) : null),
    [ok, props.structures],
  )

  // An export that matches no structure came from something the API does not show.
  const region = ok ? exportRegion(ok.header) : null
  const pinWorld =
    ok && region ? toWorld(region, ok.header.x, ok.header.y) : null
  const existingPin =
    pinWorld &&
    props.pinnedSites.find(
      (p) => Math.hypot(p.wx - pinWorld.x, p.wy - pinWorld.y) < 3,
    )

  const structure = match && match.kind !== 'none' ? match.structure : null
  const unresolved = items.filter((i) => i.code === null)
  const isDelta = ok?.kind === 'delta-suspected'
  const mismatch =
    structure && props.openedFor && props.openedFor.id !== structure.key
  const wrongSide =
    structure && props.faction && structure.team !== props.faction

  let canSave = false
  if (ok && !isDelta && items.length > 0) {
    if (structure) canSave = match?.kind === 'exact' || confirmedNear
    else canSave = Boolean(existingPin) || (createPin && pinWorld !== null)
  }

  const save = () => {
    if (!ok) return
    const base = {
      id: newId('sp'),
      schema: 1 as const,
      shard: props.shard,
      warId: props.warId,
      name: ok.header.stockpileName,
      header: {
        hexDisplay: ok.header.hexDisplay,
        town: ok.header.town,
        typeDisplay: ok.header.typeDisplay,
        exportedAtRaw: ok.header.exportedAtRaw,
      },
      importedAt: Date.now(),
      items,
      rawText: text,
    }
    if (structure) {
      props.onSave(
        {
          ...base,
          siteId: structure.key,
          anchor: anchorOf(
            structure.region,
            structure.iconType,
            structure.x,
            structure.y,
          ),
          teamAtImport: structure.team,
        },
        null,
      )
      return
    }
    if (!pinWorld) return
    const pin: PinnedSite = existingPin ?? {
      id: newId('pin'),
      shard: props.shard,
      warId: props.warId,
      kind: 'bunker-base',
      name: `${ok.header.typeDisplay} · ${ok.header.town}`,
      wx: pinWorld.x,
      wy: pinWorld.y,
      capabilities: [],
      createdAt: Date.now(),
    }
    props.onSave(
      {
        ...base,
        siteId: pin.id,
        anchor: null,
        // A pinned site is yours by definition.
        teamAtImport: props.faction ?? 'NONE',
      },
      existingPin ? null : pin,
    )
  }

  return (
    <Dialog title="Import a stockpile" onClose={props.onClose} wide>
      <div className="space-y-3">
        <p className="text-xs text-zinc-400">
          In game, pin the stockpile's map tooltip and use copy to clipboard,
          then paste here.
          {props.openedFor ? ` Opened for ${props.openedFor.label}.` : ''}
        </p>
        <textarea
          autoFocus
          className={`${inputClass} h-36 font-mono text-xs`}
          placeholder={`${SAMPLE}\n7.62mm (Crate),60\n…`}
          aria-label="Stockpile export"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setConfirmedNear(false)
            setCreatePin(false)
          }}
        />

        {parsed && !parsed.ok && (
          <Notice tone="error">
            {parsed.error === 'no-header'
              ? 'This does not look like a stockpile export: the first line should name the hex, town, structure and coordinates.'
              : parsed.error === 'too-large'
                ? 'That is too much text for a stockpile export.'
                : 'Nothing to import.'}
          </Notice>
        )}

        {ok && (
          <>
            <div className="rounded border border-zinc-800 bg-zinc-950/60 p-2 text-xs">
              <div className="font-medium text-zinc-100">
                {ok.header.typeDisplay} · {ok.header.town},{' '}
                {ok.header.hexDisplay}
              </div>
              <div className="text-zinc-400">
                Stockpile: {ok.header.stockpileName || '(unnamed)'}
                {ok.header.exportedAtRaw
                  ? ` · exported ${ok.header.exportedAtRaw}`
                  : ''}
              </div>
            </div>

            {isDelta && (
              <Notice tone="error">
                This looks like a delta export (signed quantities), not
                stockpile contents. Export the full contents instead.
              </Notice>
            )}

            {structure && (
              <Notice tone={match?.kind === 'exact' ? 'info' : 'warn'}>
                {match?.kind === 'exact' ? 'Matched to ' : 'Closest match is '}
                <strong>
                  {structure.def.name}, {structure.locality ?? structure.town},{' '}
                  {structure.regionDisplayName}
                </strong>{' '}
                ({TEAM_LABELS[structure.team]}).
                {match?.kind === 'near' && (
                  <label className="mt-1 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={confirmedNear}
                      onChange={(e) => setConfirmedNear(e.target.checked)}
                    />
                    Yes, attach it to this structure
                  </label>
                )}
              </Notice>
            )}
            {mismatch && (
              <Notice tone="warn">
                You opened this from {props.openedFor?.label}, but the export is
                for a different structure. It will be attached to the one it
                matches.
              </Notice>
            )}
            {wrongSide && (
              <Notice tone="warn">
                That structure is not held by your faction right now, so the
                planner will not use this stockpile.
              </Notice>
            )}
            {!structure && existingPin && (
              <Notice tone="info">
                Matched to your pinned site <strong>{existingPin.name}</strong>.
              </Notice>
            )}
            {!structure && !existingPin && pinWorld && (
              <Notice tone="warn">
                No structure on the map is at these coordinates, so this is
                probably a player-built base.
                <label className="mt-1 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={createPin}
                    onChange={(e) => setCreatePin(e.target.checked)}
                  />
                  Pin a new site here and attach the stockpile to it
                </label>
              </Notice>
            )}
            {!structure && !pinWorld && (
              <Notice tone="error">
                The hex name “{ok.header.hexDisplay}” is not one this map knows,
                and no structure matches the coordinates.
              </Notice>
            )}

            {ok.warnings.map((w) => (
              <Notice key={w} tone="warn">
                {w}
              </Notice>
            ))}
            {unresolved.length > 0 && (
              <Notice tone="warn">
                {unresolved.length} item{unresolved.length === 1 ? '' : 's'} not
                in the catalog (kept as pasted, ignored by the planner):{' '}
                {unresolved.map((u) => u.name).join(', ')}
              </Notice>
            )}

            <div className="max-h-56 overflow-y-auto rounded border border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-zinc-800 text-zinc-300">
                  <tr>
                    <th className="px-2 py-1 font-medium">Item</th>
                    <th className="px-2 py-1 text-right font-medium">
                      Quantity
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr
                      key={`${i.name}-${i.crated}`}
                      className="border-t border-zinc-800"
                    >
                      <td
                        className={`px-2 py-1 ${i.code === null ? 'text-amber-300' : ''}`}
                      >
                        {i.name}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {i.quantity.toLocaleString('en-US')}
                        {i.crated ? ' crates' : ''}
                      </td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr>
                      <td className="px-2 py-2 text-zinc-500" colSpan={2}>
                        The export has no items with a quantity above zero.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="flex justify-end gap-2">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canSave} onClick={save}>
            Save stockpile
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
