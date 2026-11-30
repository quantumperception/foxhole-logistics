import { describe, expect, it } from 'vitest'
import { labelScale, labelText } from '#/client/map/label-style'

describe('labelText', () => {
  it.each([12, 13, 14, 16, 17, 21])(
    'keeps the %ipx halo and its edge ramp inside the SDF field',
    (size) => {
      const { fontSettings, outlineWidth } = labelText(size)
      // deck.gl draws the halo out to 0.75 * outlineWidth atlas px past the glyph edge.
      const haloAtlasPx = 0.75 * outlineWidth
      const rampAtlasPx = fontSettings.smoothing * fontSettings.radius
      const fieldAtlasPx = Math.min(
        fontSettings.buffer,
        fontSettings.radius * (1 - fontSettings.cutoff),
      )
      expect(haloAtlasPx + rampAtlasPx).toBeLessThanOrEqual(fieldAtlasPx)
    },
  )

  it('makes the halo the requested width on screen', () => {
    const { fontSettings, outlineWidth } = labelText(16, 2)
    const haloScreenPx = (0.75 * outlineWidth * 16) / fontSettings.fontSize
    expect(haloScreenPx).toBeCloseTo(2)
  })
})

describe('labelScale', () => {
  it('is 1 at zoom 0 and grows with zoom', () => {
    expect(labelScale(0)).toBe(1)
    expect(labelScale(1)).toBeGreaterThan(labelScale(0))
  })

  it('stays inside its bounds across the map zoom range', () => {
    for (let zoom = -4; zoom <= 2.5; zoom += 0.25) {
      const scale = labelScale(zoom)
      expect(scale).toBeGreaterThanOrEqual(0.75)
      expect(scale).toBeLessThanOrEqual(1.3)
    }
  })
})
