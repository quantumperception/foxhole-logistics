// Cards and menus that open at a point on the map and never leave it.

import { useLayoutEffect, useRef, useState } from 'react'
import { placeTooltip } from './place-tooltip'
import type { ReactNode } from 'react'

/** Positions an absolutely placed element next to (x, y), kept inside its offset parent. */
function useFloatingPosition(x: number, y: number, gap?: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Measure after every render: the content (and so the size) changes with the target.
  useLayoutEffect(() => {
    const el = ref.current
    const parent = el?.offsetParent as HTMLElement | null
    if (!el || !parent) return
    const next = placeTooltip(
      { x, y },
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: parent.clientWidth, height: parent.clientHeight },
      gap,
    )
    setPos((prev) =>
      prev && prev.left === next.left && prev.top === next.top ? prev : next,
    )
  })

  const style = {
    left: pos?.left ?? x,
    top: pos?.top ?? y,
    visibility: pos ? ('visible' as const) : ('hidden' as const),
  }
  return { ref, style }
}

export function MapTooltip(props: {
  x: number
  y: number
  /** Narrow cards for simple markers, wide for structures. */
  width?: 'narrow' | 'wide'
  children: ReactNode
}) {
  const { ref, style } = useFloatingPosition(props.x, props.y)
  return (
    <div
      ref={ref}
      role="tooltip"
      className={`panel pointer-events-none absolute z-10 space-y-2.5 rounded-sm p-3 ${
        props.width === 'narrow' ? 'w-56' : 'w-72'
      }`}
      style={style}
    >
      {props.children}
    </div>
  )
}

/** The right-click menu's frame: opens at the click, flipped to stay on screen. */
export function MapMenu(props: { x: number; y: number; children: ReactNode }) {
  const { ref, style } = useFloatingPosition(props.x, props.y, 2)
  return (
    <div
      ref={ref}
      role="menu"
      className="panel absolute z-20 w-56 overflow-hidden rounded-sm text-sm"
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      {props.children}
    </div>
  )
}

/** Muted footer line telling the user what they can do with the thing under the cursor. */
export function HoverHint(props: { children: ReactNode }) {
  return (
    <div className="border-t border-ink-700/80 pt-1.5 text-[11px] text-ink-500">
      {props.children}
    </div>
  )
}
