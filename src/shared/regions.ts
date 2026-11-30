// Region layout table. (q, p) from notbadjon/foxhole-hexes (MIT); display names are the
// in-game names, which differ from the API names in places (MooringCountyHex = The Moors).

export interface RegionDef {
  apiName: string
  displayName: string
  q: number
  p: number
}

const R = (
  apiName: string,
  displayName: string,
  q: number,
  p: number,
): RegionDef => ({ apiName, displayName, q, p })

export const REGIONS: ReadonlyArray<RegionDef> = [
  R('DeadLandsHex', 'Deadlands', 0, 0),
  R('CallahansPassageHex', "Callahan's Passage", -1, 0),
  R('UmbralWildwoodHex', 'Umbral Wildwood', 1, 0),
  R('MarbanHollow', 'Marban Hollow', -1, 1),
  R('LinnMercyHex', 'The Linn of Mercy', 0, -1),
  R('LochMorHex', 'Loch Mór', 1, -1),
  R('DrownedValeHex', 'The Drowned Vale', 0, 1),
  R('MooringCountyHex', 'The Moors', -1, -1),
  R('ReachingTrailHex', 'Reaching Trail', -2, 0),
  R('ViperPitHex', 'Viper Pit', -2, 1),
  R('GreatMarchHex', 'Great March', 2, 0),
  R('HeartlandsHex', 'The Heartlands', 2, -1),
  R('ShackledChasmHex', 'Shackled Chasm', 1, 1),
  R('AcrithiaHex', 'Acrithia', 2, 1),
  R('KalokaiHex', 'Kalokai', 3, 0),
  R('RedRiverHex', 'Red River', 3, -1),
  R('AshFieldsHex', 'Ash Fields', 3, -2),
  R('OriginHex', 'Origin', 3, -3),
  R('SableportHex', 'Sableport', 2, -2),
  R('WestgateHex', 'Westgate', 2, -3),
  R('FishermansRowHex', "Fisherman's Row", 2, -4),
  R('StemaLandingHex', 'Stema Landing', 3, -4),
  R('OarbreakerHex', 'The Oarbreaker Isles', 3, -5),
  R('KingsCageHex', "King's Cage", 1, -2),
  R('FarranacCoastHex', 'Farranac Coast', 1, -3),
  R('StonecradleHex', 'Stonecradle', 0, -2),
  R('NevishLineHex', 'Nevish Line', 0, -3),
  R('CallumsCapeHex', "Callum's Cape", -1, -2),
  R('SpeakingWoodsHex', 'Speaking Woods', -2, -1),
  R('BasinSionnachHex', 'Basin Sionnach', -3, 0),
  R('HowlCountyHex', 'Howl County', -3, 1),
  R('ClansheadValleyHex', 'Clanshead Valley', -3, 2),
  R('MorgensCrossingHex', "Morgen's Crossing", -3, 3),
  R('GodcroftsHex', 'Godcrofts', -3, 4),
  R('WeatheredExpanseHex', 'Weathered Expanse', -2, 2),
  R('StlicanShelfHex', 'Stlican Shelf', -2, 3),
  R('TempestIslandHex', 'Tempest Island', -2, 4),
  R('TheFingersHex', 'The Fingers', -2, 5),
  R('ClahstraHex', 'The Clahstra', -1, 2),
  R('EndlessShoreHex', 'Endless Shore', -1, 3),
  R('AllodsBightHex', "Allod's Bight", 0, 2),
  R('ReaversPassHex', "Reaver's Pass", 0, 3),
  R('TerminusHex', 'Terminus', 1, 2),
  // Regions added in Update 63 (Airborne).
  R('OlavisWakeHex', "Olavi's Wake", 2, -6),
  R('PalantineBermHex', 'Palantine Berm', 2, -5),
  R('PariPeakHex', 'Pari Peak', 1, -5),
  R('GutterHex', 'The Gutter', 1, -4),
  R('KuuraStrandHex', 'Kuura Strand', 0, -4),
  R('LykosIsleHex', 'Lykos Isle', -3, 5),
  R('OnyxHex', 'Ónyx', 0, 4),
  R('TyrantFoothillsHex', 'Tyrant Foothills', -1, 5),
  R('PipersEnclaveHex', "Piper's Enclave", -2, 6),
  R('WrestaHex', 'Wresta', -1, 4),
]

const BY_NAME = new Map(REGIONS.map((r) => [r.apiName, r]))

export function regionDef(apiName: string): RegionDef | undefined {
  return BY_NAME.get(apiName)
}

/**
 * Regions the current war does not use: on the world map, but missing from the War API's
 * map list. Smaller wars run on a subset of the world.
 */
export function regionsOutOfPlay(inPlay: Iterable<string>): Set<string> {
  const active = new Set(inPlay)
  const out = new Set<string>()
  for (const r of REGIONS) {
    if (!active.has(r.apiName)) out.add(r.apiName)
  }
  return out
}

/** Lowercase, strip diacritics, fold curly quotes: for matching user-facing names. */
export function foldName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const BY_DISPLAY = new Map(REGIONS.map((r) => [foldName(r.displayName), r]))

/** Resolve an in-game hex name ("The Moors", "Deadlands") to a region. */
export function regionByDisplayName(name: string): RegionDef | undefined {
  const folded = foldName(name)
  return (
    BY_DISPLAY.get(folded) ??
    BY_DISPLAY.get(`the ${folded}`) ??
    BY_DISPLAY.get(folded.replace(/^the /, ''))
  )
}
