// War API iconType catalog. Source: clapfoot/warapi README. Unknown types (live data has
// undocumented ones such as 97) must degrade to "Unknown structure", never throw.

export type StructureCategory =
  | 'base'
  | 'production'
  | 'storage'
  | 'resource'
  | 'service'
  | 'military'
  | 'other'

export interface IconDef {
  iconType: number
  name: string
  /** Structures that are the same thing at different tiers share a family. */
  family: string
  category: StructureCategory
  /** File stem in warapi Images/MapIcons, without extension. */
  iconFile: string
  /** Can hold a stockpile exported from the game. */
  stockpileCapable: boolean
  /** Short label when listed as a service of a town; null when not worth listing. */
  service: string | null
}

const D = (
  iconType: number,
  name: string,
  category: StructureCategory,
  iconFile: string,
  opts: { family?: string; stockpile?: boolean; service?: string | null } = {},
): IconDef => ({
  iconType,
  name,
  family: opts.family ?? `t${iconType}`,
  category,
  iconFile,
  stockpileCapable: opts.stockpile ?? false,
  service: opts.service === undefined ? name : opts.service,
})

const DEFS: Array<IconDef> = [
  D(11, 'Hospital', 'service', 'MapIconMedical'),
  D(12, 'Garage', 'production', 'MapIconVehicle'),
  D(17, 'Refinery', 'production', 'MapIconManufacturing'),
  D(18, 'Shipyard', 'production', 'MapIconShipyard'),
  D(19, 'Engineering Center', 'service', 'MapIconTechCenter'),
  D(20, 'Salvage Field', 'resource', 'MapIconSalvage', { service: null }),
  D(21, 'Component Field', 'resource', 'MapIconComponents', { service: null }),
  D(22, 'Fuel Field', 'resource', 'MapIconFuel', { service: null }),
  D(23, 'Sulfur Field', 'resource', 'MapIconSulfur', { service: null }),
  D(27, 'Keep', 'base', 'MapIconKeep', { stockpile: true, service: null }),
  D(28, 'Observation Tower', 'military', 'MapIconObservationTower'),
  D(29, 'Fort', 'military', 'MapIconFort'),
  D(30, 'Troop Ship', 'military', 'MapIconTroopShip', { service: null }),
  D(32, 'Sulfur Mine', 'resource', 'MapIconSulfurMine', { service: null }),
  D(33, 'Storage Depot', 'storage', 'MapIconStorageFacility', {
    stockpile: true,
  }),
  D(34, 'Factory', 'production', 'MapIconFactory'),
  D(35, 'Garrison Station', 'service', 'MapIconSafehouse'),
  D(37, 'Rocket Site', 'military', 'MapIconRocketSite', { service: null }),
  D(38, 'Salvage Mine', 'resource', 'MapIconSalvageMine', { service: null }),
  D(39, 'Construction Yard', 'production', 'MapIconConstructionYard'),
  D(40, 'Component Mine', 'resource', 'MapIconComponentMine', {
    service: null,
  }),
  D(45, 'Relic Base', 'base', 'MapIconRelicBase', {
    stockpile: true,
    service: null,
  }),
  D(
    51,
    'Mass Production Factory',
    'production',
    'MapIconMassProductionFactory',
  ),
  D(52, 'Seaport', 'storage', 'MapIconSeaport', { stockpile: true }),
  D(53, 'Coastal Gun', 'military', 'MapIconCoastalGun'),
  D(54, 'Soul Factory', 'other', 'MapIconSoulFactory', { service: null }),
  D(56, 'Town Base (Tier 1)', 'base', 'MapIconTownBaseTier1', {
    family: 'townbase',
    stockpile: true,
    service: null,
  }),
  D(57, 'Town Base (Tier 2)', 'base', 'MapIconTownBaseTier2', {
    family: 'townbase',
    stockpile: true,
    service: null,
  }),
  D(58, 'Town Base (Tier 3)', 'base', 'MapIconTownBaseTier3', {
    family: 'townbase',
    stockpile: true,
    service: null,
  }),
  D(59, 'Storm Cannon', 'military', 'MapIconStormCannon'),
  D(60, 'Intel Center', 'military', 'MapIconIntelCenter'),
  D(61, 'Coal Field', 'resource', 'MapIconCoal', { service: null }),
  D(62, 'Oil Field', 'resource', 'MapIconOilWell', { service: null }),
  D(70, 'Rocket Target', 'military', 'MapIconRocketTarget', { service: null }),
  D(71, 'Rocket Ground Zero', 'military', 'MapIconRocketGroundZero', {
    service: null,
  }),
  D(72, 'Rocket Site (armed)', 'military', 'MapIconRocketSiteWithRocket', {
    service: null,
  }),
  D(75, 'Oil Rig', 'resource', 'MapIconFacilityMineOilRig', { service: null }),
  D(83, 'Weather Station', 'military', 'MapIconWeatherStation'),
  D(84, 'Mortar House', 'military', 'MapIconMortarHouse'),
  D(88, 'Aircraft Depot', 'storage', 'MapIconAircraftDepot', {
    stockpile: true,
  }),
  D(89, 'Aircraft Factory', 'production', 'MapIconAircraftFactory'),
  D(90, 'Aircraft Radar', 'military', 'MapIconAircraftRadar'),
  D(91, 'Runway (Tier 1)', 'military', 'MapIconAircraftRunwayT1', {
    family: 'runway',
    service: 'Runway',
  }),
  D(92, 'Runway (Tier 2)', 'military', 'MapIconAircraftRunwayT2', {
    family: 'runway',
    service: 'Runway',
  }),
]

const BY_TYPE = new Map(DEFS.map((d) => [d.iconType, d]))

export const UNKNOWN_ICON_FILE = 'Unknown'

export function iconDef(iconType: number): IconDef {
  return (
    BY_TYPE.get(iconType) ?? {
      iconType,
      name: `Unknown structure (${iconType})`,
      family: `t${iconType}`,
      category: 'other',
      iconFile: UNKNOWN_ICON_FILE,
      stockpileCapable: false,
      service: null,
    }
  )
}

export function isKnownIcon(iconType: number): boolean {
  return BY_TYPE.has(iconType)
}

export const ALL_ICON_DEFS: ReadonlyArray<IconDef> = DEFS

export const CATEGORY_LABELS: Record<StructureCategory, string> = {
  base: 'Bases',
  production: 'Production',
  storage: 'Storage',
  resource: 'Resources',
  service: 'Services',
  military: 'Military',
  other: 'Other',
}

/** Town bases and relic bases: these define who controls the ground around them. */
export function isControlPoint(iconType: number): boolean {
  return (
    iconType === 45 || iconType === 27 || (iconType >= 56 && iconType <= 58)
  )
}
