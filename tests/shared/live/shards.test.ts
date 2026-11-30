import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SHARD,
  SHARDS,
  isShardId,
  shardById,
} from '#/shared/live/shards'

describe('shards', () => {
  it('keeps the ids stored with user data', () => {
    expect(SHARDS.map((s) => s.id)).toEqual(['able', 'baker', 'charlie', 'dev'])
    expect(DEFAULT_SHARD).toBe('able')
  })

  it('points each shard at its own War API host', () => {
    const urls = SHARDS.map((s) => s.baseUrl)
    expect(new Set(urls).size).toBe(urls.length)
    for (const url of urls) {
      expect(url).toMatch(
        /^https:\/\/war-service-[a-z0-9-]+\.foxholeservices\.com\/api$/,
      )
    }
  })

  it('falls back to the default shard for unknown ids', () => {
    expect(shardById('dev').label).toBe('Dev Branch')
    expect(shardById('prepatch').id).toBe(DEFAULT_SHARD)
    expect(isShardId('baker')).toBe(true)
    expect(isShardId('prepatch')).toBe(false)
  })
})
