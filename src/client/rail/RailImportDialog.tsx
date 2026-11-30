// Pasting a rail network shared by someone else: a preview of what it adds, merges or
// skips, applied only when the user confirms.

import { useMemo, useState } from 'react'
import { Button, Dialog, Notice, inputClass } from '../ui'
import { mergeRailNetwork, parseRailNetwork } from '#/shared/rail-exchange'
import type { PinnedSite } from '#/shared/pinned-site'
import type { RailLink } from '#/shared/rail'
import type { RailMergePlan } from '#/shared/rail-exchange'

interface Props {
  initialText: string
  shard: string
  warId: string
  mine: {
    sites: ReadonlyArray<PinnedSite>
    links: ReadonlyArray<RailLink>
    destroyedBridges: ReadonlyArray<{ x: number; y: number }>
  }
  newId: (prefix: string) => string
  onApply: (plan: RailMergePlan) => Promise<void>
  onClose: () => void
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`

export function RailImportDialog(props: Props) {
  const [text, setText] = useState(props.initialText)
  const [busy, setBusy] = useState(false)
  const result = useMemo(():
    | { plan: RailMergePlan; error: null }
    | { plan: null; error: string | null } => {
    if (!text.trim()) return { plan: null, error: null }
    try {
      const doc = parseRailNetwork(text, {
        shard: props.shard,
        warId: props.warId,
      })
      return {
        plan: mergeRailNetwork(props.mine, doc, props.newId),
        error: null,
      }
    } catch (err) {
      return {
        plan: null,
        error: err instanceof Error ? err.message : 'It could not be read.',
      }
    }
  }, [text, props.shard, props.warId, props.mine, props.newId])
  const plan = result.plan
  const nothing =
    plan !== null &&
    plan.addStations.length +
      plan.mergeStations.length +
      plan.addLinks.length +
      plan.replaceLinks.length +
      plan.addDestroyedBridges.length ===
      0

  return (
    <Dialog title="Paste rail network" onClose={props.onClose}>
      <div className="space-y-3 p-4 text-xs">
        <div className="text-ink-300">
          Paste the text from &ldquo;Copy rail network&rdquo;. Nothing changes
          until you apply it.
        </div>
        <textarea
          className={`${inputClass} h-28 font-mono text-[11px]`}
          aria-label="Rail network text"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {result.error && <Notice tone="error">{result.error}</Notice>}
        {plan && (
          <ul className="list-disc space-y-0.5 pl-4 text-ink-200">
            <li>{count(plan.addStations.length, 'new rail station')}</li>
            <li>
              {count(
                plan.mergeStations.length,
                'of your pinned sites',
                'of your pinned sites',
              )}{' '}
              {plan.mergeStations.length === 1 ? 'becomes' : 'become'} a rail
              station (an imported station is within about 40 m)
            </li>
            <li>{count(plan.addLinks.length, 'new rail link')}</li>
            <li>
              {count(plan.replaceLinks.length, 'straight link')} of yours{' '}
              {plan.replaceLinks.length === 1 ? 'gets' : 'get'} drawn track
            </li>
            {plan.skippedLinks > 0 && (
              <li className="text-ink-400">
                {count(plan.skippedLinks, 'link')} skipped: you already have
                {plan.skippedLinks === 1 ? ' it' : ' them'}
              </li>
            )}
            <li>
              {count(plan.addDestroyedBridges.length, 'bridge')} marked
              destroyed
            </li>
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!plan || nothing || busy}
            onClick={() => {
              if (!plan) return
              setBusy(true)
              void props.onApply(plan).finally(() => setBusy(false))
            }}
          >
            {nothing ? 'Nothing new' : 'Apply'}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
