// A short spotlight tour of the app: dims the page, highlights one area per step and says
// what it is for. Targets are elements marked with data-tour="<id>".

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../ui'
import { placeCard } from './onboarding'
import type { Box } from './onboarding'
import type { ReactNode } from 'react'

export interface TourStep {
  /** data-tour id of the element to highlight; null for a centred card. */
  target: string | null
  title: string
  body: ReactNode
  /** The highlighted element stays clickable during this step. */
  interactive?: boolean
  /** Leave the step out when its element is not on the page. */
  optional?: boolean
}

const em = (text: string) => <span className="text-ink-100">{text}</span>

export const TOUR_STEPS: Array<TourStep> = [
  {
    target: null,
    title: 'Welcome to Foxhole Logistics',
    body: (
      <>
        A live war map and a logistics run planner for trucks, ships and trains.
        This quick tour shows where things are; skip it any time.
      </>
    ),
  },
  {
    target: 'faction',
    title: 'Pick your side',
    body: <>Runs are planned for your faction and keep off enemy ground.</>,
    interactive: true,
    optional: true,
  },
  {
    target: 'map',
    title: 'The map',
    body: (
      <>
        {em('Hover')} an icon for its details, {em('click')} to select it.{' '}
        {em('Right-click')} the map to set a start point, pin a site or block a
        road.
      </>
    ),
  },
  {
    target: 'map',
    title: 'Bridges and rail',
    body: (
      <ul className="list-disc space-y-1 pl-4">
        <li>Right-click a bridge to mark it destroyed; routes avoid it.</li>
        <li>
          Pin a site as a {em('Rail station')}, right-click it and choose{' '}
          {em('Link rail to…')} for a straight link (an estimate).
        </li>
        <li>{em('Draw track for this link')} for exact train times.</li>
      </ul>
    ),
  },
  {
    target: 'filters',
    title: 'Show and layers',
    body: (
      <>
        The top button chooses which structures appear and which layers are
        drawn: territory, roads, bridges, rail, the grid and more. The others
        zoom in, out and back to the whole map.
      </>
    ),
  },
  {
    target: 'plan-tab',
    title: 'Plan a run',
    body: (
      <>
        <ol className="list-decimal space-y-1 pl-4">
          <li>Click a base or pinned site and press {em('Deliver here')}.</li>
          <li>
            Add supplies or choose a vehicle (it can carry supplies and drive
            itself), and pick your truck.
          </li>
          <li>
            Press {em('Plan run')}: you get each step (gather, refine, make,
            deliver) drawn on the map. Tick steps off as you go.
          </li>
        </ol>
        <p className="mt-1.5">
          Refineries, factories and fields come from the live map; you never add
          them. Fields on enemy-held ground are skipped.
        </p>
      </>
    ),
  },
  {
    target: 'data-tab',
    title: 'My data',
    body: (
      <>
        {em('Paste')} a stockpile export anywhere on the page to import it.
        Saved runs and backups of your stockpiles, sites, blocks and rail links
        live here, in this browser only.
      </>
    ),
  },
  {
    target: 'help',
    title: 'Help and feedback',
    body: <>Replay this tour or get in touch any time from here.</>,
  },
]

const PAD = 6
const RAISED = 'tour-raised'

const findTarget = (id: string | null): HTMLElement | null =>
  id ? document.querySelector<HTMLElement>(`[data-tour="${id}"]`) : null

function boxOf(el: HTMLElement | null): Box | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return {
    left: r.left - PAD,
    top: r.top - PAD,
    width: r.width + PAD * 2,
    height: r.height + PAD * 2,
  }
}

export function Tour(props: {
  steps: Array<TourStep>
  onClose: (completed: boolean) => void
}) {
  // Optional steps whose element is missing (e.g. no war data yet) are dropped up front.
  const [steps] = useState(() =>
    props.steps.filter((s) => !s.optional || findTarget(s.target) !== null),
  )
  const [index, setIndex] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const step = steps[index]
  const last = index === steps.length - 1

  const onCloseRef = useRef(props.onClose)
  onCloseRef.current = props.onClose

  // Measure the target and the card, then place the card next to the spotlight.
  useLayoutEffect(() => {
    const target = findTarget(step.target)
    const layout = () => {
      const next = boxOf(target)
      setBox(next)
      const card = cardRef.current
      if (!card) return
      setPos(
        placeCard(
          next,
          { width: card.offsetWidth, height: card.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      )
    }
    layout()
    // Targets can change size mid-step (picking a side hides its hint).
    const observer = target ? new ResizeObserver(layout) : null
    if (target) observer?.observe(target)
    window.addEventListener('resize', layout)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', layout)
    }
  }, [step])

  // Interactive steps lift their element above the click blocker.
  useEffect(() => {
    if (!step.interactive) return
    const el = findTarget(step.target)
    el?.classList.add(RAISED)
    return () => el?.classList.remove(RAISED)
  }, [step])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current(false)
      else if (e.key === 'ArrowRight') {
        if (index < steps.length - 1) setIndex(index + 1)
        else onCloseRef.current(true)
      } else if (e.key === 'ArrowLeft' && index > 0) setIndex(index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, steps.length])

  return (
    <>
      {/* Blocks the page while the tour is open. */}
      <div className="fixed inset-0 z-50" aria-hidden="true" />
      {/* The spotlight: its huge shadow dims everything else. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed z-50 rounded-sm transition-all duration-200"
        style={
          box
            ? {
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
                boxShadow:
                  '0 0 0 1px var(--color-khaki-400), 0 0 0 9999px rgb(0 0 0 / 0.7)',
              }
            : { inset: 0, background: 'rgb(0 0 0 / 0.7)' }
        }
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={step.title}
        className="panel fixed z-[60] w-72 space-y-2 rounded-sm p-3 text-ink-100"
        style={
          pos
            ? { left: pos.left, top: pos.top }
            : { left: 0, top: 0, visibility: 'hidden' }
        }
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-sm font-semibold uppercase tracking-[0.12em] text-ink-50">
            {step.title}
          </h2>
          <span className="shrink-0 text-[11px] tabular-nums text-ink-500">
            {index + 1} / {steps.length}
          </span>
        </div>
        <div className="text-xs leading-relaxed text-ink-300">{step.body}</div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            className="text-xs text-ink-500 hover:text-ink-200"
            onClick={() => props.onClose(false)}
          >
            Skip tour
          </button>
          <div className="flex gap-2">
            {index > 0 && (
              <Button onClick={() => setIndex(index - 1)}>Back</Button>
            )}
            <Button
              variant="primary"
              onClick={() => (last ? props.onClose(true) : setIndex(index + 1))}
            >
              {last ? 'Done' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </>
  )
}
