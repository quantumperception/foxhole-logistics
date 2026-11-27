// Parser for the game's "copy to clipboard" stockpile export (Update 64/65):
//
//   Terminus - Rising Loom - Seaport - Public - X: 0.4577449 Y: 0.6644695,2026.06.23-16.30.38
//   7.62mm (Crate),60
//   O’Brien V.101 Freeman,2
//
// The first non-blank line is a header; every other non-blank line is "<name>,<integer>".
// There is no column header row. Blank lines only separate categories.

export interface ExportHeader {
  hexDisplay: string
  town: string
  typeDisplay: string
  /** "Public" or a reserve stockpile name; may be empty. */
  stockpileName: string
  x: number
  y: number
  exportedAtRaw: string | null
}

export interface RawRow {
  /** Name as pasted, including any trailing "(Crate)". */
  name: string
  quantity: number
}

export type ParseResult =
  | {
      ok: true
      header: ExportHeader
      rows: Array<RawRow>
      /** 'delta-suspected' when any quantity is signed: not a contents export. */
      kind: 'contents' | 'delta-suspected'
      warnings: Array<string>
    }
  | { ok: false; error: 'empty' | 'no-header' | 'too-large' }

const MAX_BYTES = 200_000
const MAX_HEADER = 1024

// Decimal commas appear in exports from before Update 65 and some locales.
const NUM = String.raw`-?\d+(?:[.,]\d+)?`
const TAIL = new RegExp(
  String.raw`^(.*?)\s*-\s*X:\s*(${NUM})\s+Y:\s*(${NUM})\s*(?:,\s*(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}))?\s*$`,
)

const toNumber = (s: string) => Number(s.replace(',', '.'))

export function parseHeader(line: string): ExportHeader | null {
  if (line.length > MAX_HEADER) return null
  const m = TAIL.exec(line)
  if (!m) return null
  const x = toNumber(m[2])
  const y = toNumber(m[3])
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const parts = m[1].split(' - ').map((p) => p.trim())
  if (parts.length < 3) return null
  return {
    hexDisplay: parts[0],
    town: parts[1],
    typeDisplay: parts[2],
    // A stockpile name may itself contain " - ".
    stockpileName: parts.slice(3).join(' - '),
    x,
    y,
    exportedAtRaw: m.at(4) ?? null,
  }
}

export function parseStockpileExport(text: string): ParseResult {
  if (text.length > MAX_BYTES) return { ok: false, error: 'too-large' }
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
  if (lines.length === 0) return { ok: false, error: 'empty' }
  const header = parseHeader(lines[0])
  if (!header) return { ok: false, error: 'no-header' }

  const rows: Array<RawRow> = []
  const warnings: Array<string> = []
  let signed = false
  let skipped = 0
  for (const line of lines.slice(1)) {
    // Item names can contain commas; the quantity is always after the last one.
    const cut = line.lastIndexOf(',')
    const name = cut === -1 ? '' : line.slice(0, cut).trim()
    const rawQty = cut === -1 ? '' : line.slice(cut + 1).trim()
    if (name === '' || !/^[+-]?\d+$/.test(rawQty)) {
      skipped++
      continue
    }
    if (/^[+-]/.test(rawQty)) signed = true
    const quantity = Number(rawQty)
    // Exports can include empty entries; they carry no information.
    if (quantity === 0) continue
    rows.push({ name, quantity })
  }
  if (skipped > 0) {
    warnings.push(
      `${skipped} line${skipped === 1 ? '' : 's'} did not look like "name,quantity" and were skipped.`,
    )
  }
  return {
    ok: true,
    header,
    rows,
    kind: signed ? 'delta-suspected' : 'contents',
    warnings,
  }
}
