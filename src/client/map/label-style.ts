// Shared styling for map text (deck.gl TextLayer).
//
// deck.gl draws text from a signed distance field (SDF) atlas rendered at ATLAS_FONT_SIZE
// px, then scales it to the label size. Three things decide how crisp that looks:
//
// - `smoothing` is the half-width of the anti-aliasing ramp in SDF units (one unit is
//   ATLAS_RADIUS atlas px). deck.gl's default of 0.1 is a fixed value, so at 12-16 px
//   labels the ramp is under half a screen pixel and edges alias. It is derived here
//   from the label's on-screen size instead.
// - The halo needs room in the field. deck.gl's default 4 px buffer and 12 px radius
//   clip anything wider than about 1 screen px, so the atlas gets more of both.
// - deck.gl 9 divides `outlineWidth` by `radius` and then draws the halo out to
//   0.75 * outlineWidth atlas px past the glyph edge. Halo widths here are in screen px
//   and converted to that unit.

const ATLAS_FONT_SIZE = 64
/** Atlas px around each glyph encoded as distance. */
const ATLAS_RADIUS = 20
/** Padding around each glyph cell. Must cover the widest halo plus its ramp. */
const ATLAS_BUFFER = 16
/** Share of the field inside the glyph. deck.gl's shader assumes 0.25 (edge at 0.75). */
const ATLAS_CUTOFF = 0.25
/** Total width of the edge ramp, in device pixels. */
const EDGE_RAMP_DEVICE_PX = 1.4

const HALO_RGBA: [number, number, number, number] = [0, 0, 0, 235]

function devicePixelRatio(): number {
  if (typeof window === 'undefined') return 1
  return Math.min(Math.max(window.devicePixelRatio || 1, 1), 3)
}

/**
 * Halo and font settings for text drawn at about `sizePx` CSS px. The halo is
 * `haloPx` wide at that size and scales with the text if `sizeScale` changes it.
 */
export function labelText(sizePx: number, haloPx = 1.8) {
  const atlasPxPerScreenPx = ATLAS_FONT_SIZE / sizePx
  const rampAtlasPx =
    (EDGE_RAMP_DEVICE_PX / devicePixelRatio()) * atlasPxPerScreenPx
  return {
    fontSettings: {
      sdf: true,
      fontSize: ATLAS_FONT_SIZE,
      buffer: ATLAS_BUFFER,
      radius: ATLAS_RADIUS,
      cutoff: ATLAS_CUTOFF,
      smoothing: rampAtlasPx / 2 / ATLAS_RADIUS,
    },
    outlineWidth: (haloPx * atlasPxPerScreenPx) / 0.75,
    outlineColor: HALO_RGBA,
  }
}

// Map labels grow gently with zoom: about 10% per zoom level (each level doubles the
// map), clamped. Pixel-sized text alone reads as huge on the overview and tiny next to
// the zoom-scaled icons close up; world-sized text doubles per level and swings far
// more. The clamps keep every label inside its own pixel bounds.
const LABEL_SCALE_PER_ZOOM = 1.1
const LABEL_SCALE_MIN = 0.75
const LABEL_SCALE_MAX = 1.3

/** `sizeScale` for map labels at `zoom` (1 at zoom 0). */
export function labelScale(zoom: number): number {
  const scale = LABEL_SCALE_PER_ZOOM ** zoom
  return Math.min(Math.max(scale, LABEL_SCALE_MIN), LABEL_SCALE_MAX)
}
