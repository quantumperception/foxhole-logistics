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
      'border-khaki-500 bg-khaki-400 text-ink-950 hover:bg-khaki-300 disabled:bg-ink-700 disabled:border-ink-600 disabled:text-ink-400',
    ghost:
      'border-ink-600 bg-ink-800 text-ink-100 hover:border-ink-500 hover:bg-ink-700 disabled:text-ink-500',
    danger:
      'border-red-500/50 bg-red-950/50 text-red-200 hover:bg-red-900/60 disabled:text-ink-500',
  }[variant]
  return (
    <button
      type={props.type ?? 'button'}
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`rounded-sm border px-2.5 py-1 text-xs font-semibold tracking-wide disabled:cursor-not-allowed ${styles}`}
    >
      {props.children}
    </button>
  )
}

export function SectionTitle(props: {
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">
        {props.children}
      </div>
      <div className="h-px flex-1 bg-ink-700/70" />
      {props.aside}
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
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        className={`panel flex max-h-[90vh] w-full flex-col rounded-sm text-ink-100 ${
          props.wide ? 'max-w-3xl' : 'max-w-xl'
        }`}
      >
        <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-[0.12em] text-ink-50">
            {props.title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={props.onClose}
            className="rounded-sm px-2 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
          >
            ✕
          </button>
        </div>
        <div className="scrollbar-thin overflow-y-auto p-4">
          {props.children}
        </div>
      </div>
    </div>
  )
}

export const inputClass =
  'w-full rounded-sm border border-ink-700 bg-ink-950 px-2 py-1 text-sm text-ink-100 placeholder:text-ink-600 focus:border-khaki-500 focus:outline-none'

export function Notice(props: {
  tone: 'warn' | 'error' | 'info'
  children: ReactNode
}) {
  const styles = {
    warn: 'border-amber-500/40 bg-amber-950/40 text-amber-100',
    error: 'border-red-500/40 bg-red-950/40 text-red-100',
    info: 'border-ink-700 bg-ink-800/60 text-ink-300',
  }[props.tone]
  return (
    <div
      className={`rounded-sm border px-2 py-1.5 text-xs leading-snug ${styles}`}
    >
      {props.children}
    </div>
  )
}

/** Small uppercase tag, e.g. for structure flags. */
export function Tag(props: {
  children: ReactNode
  title?: string
  tone?: 'amber' | 'red' | 'ink'
}) {
  const styles = {
    amber: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
    red: 'border-red-400/30 bg-red-500/10 text-red-200',
    ink: 'border-ink-600 bg-ink-800 text-ink-300',
  }[props.tone ?? 'amber']
  return (
    <span
      title={props.title}
      className={`rounded-sm border px-1.5 py-px font-display text-[11px] font-semibold uppercase tracking-wider ${styles} ${
        props.title ? 'cursor-help' : ''
      }`}
    >
      {props.children}
    </span>
  )
}

/** GitHub's mark, from primer/octicons (MIT). lucide-react has no brand icons. */
export function GithubIcon(props: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={props.className}
    >
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  )
}
