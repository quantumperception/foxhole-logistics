// Where a cursor-following card goes: below-right of the cursor, flipped to the other side
// when it would overflow, then clamped inside the container.

export interface Size {
  width: number
  height: number
}

const GAP = 14
const MARGIN = 8

export function placeTooltip(
  anchor: { x: number; y: number },
  size: Size,
  bounds: Size,
  gap = GAP,
): { left: number; top: number } {
  let left = anchor.x + gap
  if (left + size.width > bounds.width - MARGIN) {
    left = anchor.x - gap - size.width
  }
  let top = anchor.y + gap
  if (top + size.height > bounds.height - MARGIN) {
    top = anchor.y - gap - size.height
  }
  const clamp = (v: number, max: number) =>
    Math.max(MARGIN, Math.min(v, Math.max(MARGIN, max - MARGIN)))
  return {
    left: clamp(left, bounds.width - size.width),
    top: clamp(top, bounds.height - size.height),
  }
}
