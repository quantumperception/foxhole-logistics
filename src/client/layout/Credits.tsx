// Attribution for the map data, art and recipes (ADR 0001): one line on the map, and the
// full text in a dialog opened from it or from the header.

import { assetUrl } from '../asset-url'
import { Dialog } from '../ui'

export function CreditsDialog(props: { onClose: () => void }) {
  return (
    <Dialog title="Credits" onClose={props.onClose}>
      <div className="space-y-2 text-xs leading-relaxed text-ink-300 [&_a]:text-khaki-300 [&_a]:underline [&_a:hover]:text-khaki-200">
        <p>
          Map data and art © Siege Camp, from the Foxhole War API (
          <a href="https://creativecommons.org/licenses/by-nc/4.0/">
            CC BY-NC 4.0
          </a>
          ).
        </p>
        <p>
          Recipes from foxhole.wiki.gg (
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">
            CC BY-NC-SA 4.0
          </a>
          ).
        </p>
        <p>Item icons © Siege Camp, used as fair use.</p>
        <p>Unofficial, non-commercial fan tool.</p>
        <p>
          <a href={assetUrl('ATTRIBUTION.txt')}>Attribution</a>
          {' · '}
          <a href={assetUrl('THIRD_PARTY_NOTICES.txt')}>Notices</a>
        </p>
      </div>
    </Dialog>
  )
}

/** The short credit line in the map's corner. */
export function MapAttribution(props: { onOpen: () => void }) {
  return (
    <div className="absolute bottom-1 left-1.5 z-10 rounded-sm bg-ink-950/60 px-1.5 py-px text-[10px] text-ink-400">
      © Siege Camp · CC BY-NC ·{' '}
      <button
        type="button"
        className="underline hover:text-ink-100"
        onClick={(e) => {
          e.stopPropagation()
          props.onOpen()
        }}
      >
        Credits
      </button>
    </div>
  )
}
