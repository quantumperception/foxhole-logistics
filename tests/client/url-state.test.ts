import { describe, expect, it } from 'vitest'
import {
  parseHidden,
  serializeHidden,
  validatePageSearch,
} from '#/client/url-state'

describe('page search params', () => {
  it('keeps valid params and drops the rest', () => {
    expect(
      validatePageSearch({
        tab: 'plan',
        sel: 'UmbralWildwoodHex|townbase|2754|2247',
        run: 'run-abc',
        shard: 'baker',
        hide: 'none,military',
        zoom: 3,
      }),
    ).toEqual({
      tab: 'plan',
      sel: 'UmbralWildwoodHex|townbase|2754|2247',
      run: 'run-abc',
      shard: 'baker',
      hide: 'none,military',
    })
    expect(
      validatePageSearch({ tab: 'site', shard: 'nowhere', sel: '', hide: 'x' }),
    ).toEqual({})
  })

  it('reads ids the router parsed as numbers', () => {
    expect(validatePageSearch({ sel: 123 })).toEqual({ sel: '123' })
  })
})

describe('hidden filters', () => {
  it('round-trips and ignores case and unknown names', () => {
    const filter = parseHidden('Military, WARDENS,bogus')
    expect(filter.teams.has('WARDENS')).toBe(false)
    expect(filter.teams.has('COLONIALS')).toBe(true)
    expect(filter.categories.has('military')).toBe(false)
    expect(filter.categories.has('base')).toBe(true)
    expect(serializeHidden(filter)).toBe('wardens,military')
  })

  it('shows everything without a param', () => {
    expect(serializeHidden(parseHidden(undefined))).toBeUndefined()
  })
})
