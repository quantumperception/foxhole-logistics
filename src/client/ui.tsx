// Small shared UI pieces.

import type { ReactNode } from 'react'

export function Button(props: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'ghost' | 'danger'
  disabled?: boolean
  type?: 'button' | 'submit'
  title?: string
}) {
  const variant = props.variant ?? 'ghost'
  const styles = {
    primary:
      'border-sky-500 bg-sky-600 text-white hover:bg-sky-500 disabled:bg-zinc-700 disabled:border-zinc-600 disabled:text-zinc-400',
    ghost:
      'border-zinc-600 bg-zinc-800 text-zinc-100 hover:bg-zinc-700 disabled:text-zinc-500',
    danger:
      'border-red-500/60 bg-red-950/60 text-red-200 hover:bg-red-900/60 disabled:text-zinc-500',
  }[variant]
  return (
    <button
      type={props.type ?? 'button'}
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed ${styles}`}
    >
      {props.children}
    </button>
  )
}

export function SectionTitle(props: { children: ReactNode }) {
  return (
    <div className="text-xs uppercase tracking-wide text-zinc-500">
      {props.children}
    </div>
  )
}

export function Dialog(props: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        className={`flex max-h-[90vh] w-full flex-col rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl ${
          props.wide ? 'max-w-3xl' : 'max-w-xl'
        }`}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <h2 className="text-sm font-semibold">{props.title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={props.onClose}
            className="rounded px-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto p-4">{props.children}</div>
      </div>
    </div>
  )
}

export const inputClass =
  'w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none'

export function Notice(props: {
  tone: 'warn' | 'error' | 'info'
  children: ReactNode
}) {
  const styles = {
    warn: 'border-amber-500/40 bg-amber-950/50 text-amber-100',
    error: 'border-red-500/40 bg-red-950/50 text-red-100',
    info: 'border-zinc-700 bg-zinc-800/60 text-zinc-300',
  }[props.tone]
  return (
    <div
      className={`rounded border px-2 py-1.5 text-xs leading-snug ${styles}`}
    >
      {props.children}
    </div>
  )
}
