import { describe, expect, it } from 'vitest'
import {
  IMM_LAYERS,
  manifestLayers,
  maskToHex,
  regionForTexture,
  toggleOverlay,
} from '#/shared/imm'

describe('IMM texture names', () => {
  it('maps game texture keys and API names to regions', () => {
    expect(regionForTexture('MapDeadLandsHex.png')?.apiName).toBe(
      'DeadLandsHex',
    )
    expect(regionForTexture('DeadLandsHex.webp')?.apiName).toBe('DeadLandsHex')
    // The game's texture key spells it "Deadlands".
    expect(regionForTexture('MapDeadlandsHex.png')?.apiName).toBe(
      'DeadLandsHex',
    )
    expect(regionForTexture('WorldMapBG.png')).toBeUndefined()
  })
})

describe('maskToHex', () => {
  it('clears corners and keeps the inside, including partial alpha', () => {
    const w = 8
    const h = 8
    const data = new Uint8Array(w * h * 4).fill(128)
    maskToHex(data, w, h)
    const alpha = (x: number, y: number) => data[(y * w + x) * 4 + 3]
    expect(alpha(0, 0)).toBe(0)
    expect(alpha(7, 7)).toBe(0)
    // Overlay transparency survives: inside pixels keep their own alpha.
    expect(alpha(4, 4)).toBe(128)
  })
})

describe('layer groups', () => {
  it('keeps one layer per exclusive group', () => {
    let selected = toggleOverlay([], 'RoadsSingle')
    selected = toggleOverlay(selected, 'RDZ')
    selected = toggleOverlay(selected, 'RoadsMulti')
    expect(selected.sort()).toEqual(['RDZ', 'RoadsMulti'])
    selected = toggleOverlay(selected, 'Rocks')
    expect(selected).toContain('Rocks')
    expect(toggleOverlay(selected, 'Rocks')).not.toContain('Rocks')
  })

  it('lists manifest layers in draw order, unknown folders last', () => {
    const order = manifestLayers({
      schema: 1,
      layers: { RailBridge: [], Custom: [], BaseMap: [], RDZ: [] },
    }).map((l) => l.dir)
    expect(order).toEqual(['BaseMap', 'RDZ', 'RailBridge', 'Custom'])
    expect(IMM_LAYERS.filter((l) => l.kind === 'base')).toHaveLength(3)
  })
})
