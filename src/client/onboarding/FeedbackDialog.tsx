// Who made this and how to reach them. Shown once after the first tour, and from the
// header's feedback button.

import { useEffect, useState } from 'react'
import { Button, Dialog, GithubIcon } from '../ui'

const CONTACTS = [
  { where: 'Discord', name: 'quantumperception' },
  { where: 'Foxhole / Steam', name: 'VeryHighTemplar' },
]

export const ISSUES_URL =
  'https://github.com/quantumperception/foxhole-logistics/issues'

export function FeedbackDialog(props: { onClose: () => void }) {
  const [copied, setCopied] = useState<{
    name: string
    ok: boolean
  } | null>(null)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = (name: string, el: HTMLElement | null) => {
    // Without clipboard access, select the name so Ctrl+C copies it.
    const selectName = () => {
      if (el) window.getSelection()?.selectAllChildren(el)
      setCopied({ name, ok: false })
    }
    try {
      navigator.clipboard
        .writeText(name)
        .then(() => setCopied({ name, ok: true }), selectName)
    } catch {
      selectName()
    }
  }

  return (
    <Dialog title="Feedback" onClose={props.onClose}>
      <div className="space-y-3 text-sm">
        <p className="leading-relaxed text-ink-300">
          Foxhole Logistics is made by one player. Bug reports, ideas and
          &ldquo;this would help my regiment&rdquo; are all welcome: add me and
          tell me how it goes.
        </p>
        <ul className="space-y-1.5">
          {CONTACTS.map((c, i) => (
            <li
              key={c.where}
              className="flex items-center justify-between gap-3 rounded-sm border border-ink-700 bg-ink-950/60 px-3 py-2"
            >
              <div className="min-w-0">
                <div className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-400">
                  {c.where}
                </div>
                <div
                  id={`contact-${i}`}
                  className="select-all truncate font-medium text-ink-50"
                >
                  {c.name}
                </div>
              </div>
              <Button
                onClick={() =>
                  copy(c.name, document.getElementById(`contact-${i}`))
                }
              >
                {copied?.name !== c.name
                  ? 'Copy'
                  : copied.ok
                    ? 'Copied'
                    : 'Press Ctrl+C'}
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3 pt-1">
          <a
            className="inline-flex items-center gap-1.5 text-xs text-ink-400 underline hover:text-ink-200"
            href={ISSUES_URL}
            target="_blank"
            rel="noreferrer"
          >
            <GithubIcon className="size-3.5 shrink-0" />
            Or open an issue on GitHub
          </a>
          <Button variant="primary" onClick={props.onClose}>
            Got it
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
