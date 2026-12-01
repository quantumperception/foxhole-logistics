// The sidebar's pinned action bar. Panels put their main buttons in it with
// <SidebarActions>, a portal into the bar, so the buttons keep their own state and
// handlers and stay visible however far the panel scrolls.

import { createContext, useContext } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

const SlotContext = createContext<HTMLElement | null>(null)

export const ActionSlotProvider = SlotContext.Provider

export function SidebarActions(props: { children: ReactNode }) {
  const slot = useContext(SlotContext)
  return slot ? createPortal(props.children, slot) : null
}

/** Classes for the bar element; it hides itself when no panel puts anything in it. */
export const actionBarClass =
  'space-y-2 border-t border-ink-700 bg-ink-900 px-4 py-2.5 shadow-[0_-8px_16px_rgb(0_0_0/0.25)] empty:hidden'
