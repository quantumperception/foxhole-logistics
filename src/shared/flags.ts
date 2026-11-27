// War API map item flags. Bits not listed here are internal and must be preserved, not
// interpreted (0x08 is common on live data and undocumented).

export const FLAG_VICTORY_BASE = 0x01
export const FLAG_BUILD_SITE = 0x04
export const FLAG_SCORCHED = 0x10
export const FLAG_TOWN_CLAIMED = 0x20

const KNOWN =
  FLAG_VICTORY_BASE | FLAG_BUILD_SITE | FLAG_SCORCHED | FLAG_TOWN_CLAIMED

export interface DecodedFlags {
  victory: boolean
  buildSite: boolean
  scorched: boolean
  townClaimed: boolean
  unknownBits: number
}

export function decodeFlags(flags: number): DecodedFlags {
  return {
    victory: (flags & FLAG_VICTORY_BASE) !== 0,
    buildSite: (flags & FLAG_BUILD_SITE) !== 0,
    scorched: (flags & FLAG_SCORCHED) !== 0,
    townClaimed: (flags & FLAG_TOWN_CLAIMED) !== 0,
    unknownBits: flags & ~KNOWN,
  }
}

export function flagLabels(flags: number): Array<string> {
  const f = decodeFlags(flags)
  const out: Array<string> = []
  if (f.victory) out.push('Victory base')
  if (f.scorched) out.push('Scorched')
  if (f.buildSite) out.push('Build site')
  if (f.townClaimed) out.push('Town claimed')
  return out
}
