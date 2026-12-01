// Drag handle on the sidebar's right edge. While dragging it sets the sidebar's width on
// the element directly, with no React state, and saves the width once, on release.

import {
  SIDEBAR_DEFAULT_WIDTH,
  clampSidebarWidth,
  uiPrefsStore,
} from '../ui-prefs'
import type { RefObject } from 'react'

const KEY_STEP = 16

export function SidebarResizer(props: {
  target: RefObject<HTMLElement | null>
}) {
  const apply = (width: number) => {
    const el = props.target.current
    if (!el) return null
    const w = clampSidebarWidth(width, window.innerWidth)
    el.style.width = `${w}px`
    return w
  }
  const save = (width: number | null) => {
    if (width !== null) uiPrefsStore.patch({ sidebarWidth: width })
  }
  const currentWidth = () =>
    props.target.current?.getBoundingClientRect().width ?? SIDEBAR_DEFAULT_WIDTH

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      className="group absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize touch-none outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const handle = e.currentTarget
        handle.setPointerCapture(e.pointerId)
        const startX = e.clientX
        const startWidth = currentWidth()
        let last: number | null = null
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        const onMove = (ev: PointerEvent) => {
          last = apply(startWidth + ev.clientX - startX)
        }
        const onUp = () => {
          handle.removeEventListener('pointermove', onMove)
          handle.removeEventListener('pointerup', onUp)
          handle.removeEventListener('pointercancel', onUp)
          document.body.style.cursor = ''
          document.body.style.userSelect = ''
          save(last)
        }
        handle.addEventListener('pointermove', onMove)
        handle.addEventListener('pointerup', onUp)
        handle.addEventListener('pointercancel', onUp)
      }}
      onDoubleClick={() => save(apply(SIDEBAR_DEFAULT_WIDTH))}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        const delta = e.key === 'ArrowRight' ? KEY_STEP : -KEY_STEP
        save(apply(currentWidth() + delta))
      }}
    >
      <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-khaki-500/70 group-focus-visible:bg-khaki-400 group-active:bg-khaki-400" />
    </div>
  )
}
