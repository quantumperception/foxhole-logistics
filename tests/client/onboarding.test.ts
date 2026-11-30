import { describe, expect, it } from 'vitest'
import { placeCard } from '#/client/onboarding/onboarding'

const viewport = { width: 1200, height: 800 }
const card = { width: 288, height: 160 }

describe('placeCard', () => {
  it('sits to the right of a small target, aligned to its top', () => {
    const target = { left: 20, top: 100, width: 280, height: 40 }
    expect(placeCard(target, card, viewport)).toEqual({ left: 314, top: 100 })
  })

  it('keeps a right-hand card inside the viewport vertically', () => {
    const target = { left: 20, top: 760, width: 280, height: 30 }
    expect(placeCard(target, card, viewport).top).toBe(800 - 160 - 12)
  })

  it('goes below a wide target when the right side has no room', () => {
    const target = { left: 900, top: 100, width: 290, height: 40 }
    expect(placeCard(target, card, viewport)).toEqual({
      left: 1200 - 288 - 12,
      top: 154,
    })
  })

  it('goes above when there is no room right or below', () => {
    const target = { left: 900, top: 700, width: 290, height: 80 }
    expect(placeCard(target, card, viewport)).toEqual({
      left: 1200 - 288 - 12,
      top: 700 - 14 - 160,
    })
  })

  it('centres on a target that fills the screen', () => {
    const target = { left: 320, top: 0, width: 880, height: 800 }
    expect(placeCard(target, card, viewport)).toEqual({
      left: 320 + (880 - 288) / 2,
      top: (800 - 160) / 2,
    })
  })

  it('centres in the viewport without a target', () => {
    expect(placeCard(null, card, viewport)).toEqual({
      left: (1200 - 288) / 2,
      top: (800 - 160) / 2,
    })
  })
})
