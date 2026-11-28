import { describe, expect, it } from 'vitest'
import { placeTooltip } from '#/client/hover/place-tooltip'

const bounds = { width: 1000, height: 600 }
const card = { width: 260, height: 200 }

describe('placeTooltip', () => {
  it('sits below-right of the cursor when there is room', () => {
    expect(placeTooltip({ x: 100, y: 100 }, card, bounds)).toEqual({
      left: 114,
      top: 114,
    })
  })

  it('flips left near the right edge and up near the bottom', () => {
    expect(placeTooltip({ x: 900, y: 500 }, card, bounds)).toEqual({
      left: 900 - 14 - 260,
      top: 500 - 14 - 200,
    })
  })

  it('stays inside the container when neither side fits', () => {
    const tall = { width: 260, height: 580 }
    const at = placeTooltip({ x: 500, y: 300 }, tall, bounds)
    expect(at.top).toBe(8)
    expect(at.top + tall.height).toBeLessThanOrEqual(bounds.height)
  })
})
