/**
 * Shared halo for map text. deck.gl reads `outlineWidth` as a fraction (0–1) of the
 * glyph's SDF buffer, not as pixels: values above 1 flood the whole distance field
 * and smear the letters.
 */
export const LABEL_HALO = {
  fontSettings: { sdf: true },
  outlineWidth: 0.65,
  outlineColor: [0, 0, 0, 235] as [number, number, number, number],
} as const
