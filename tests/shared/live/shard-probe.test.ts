import { describe, expect, it } from 'vitest'
import { findWorkingShard, shardPreference } from '#/shared/live/shard-probe'
import { SHARDS } from '#/shared/live/shards'
import type { FetchLike } from '#/shared/live/warapi-client'
import type { ShardId } from '#/shared/live/shards'

const hostOf = (id: ShardId) => SHARDS.find((s) => s.id === id)!.baseUrl

type Answer = 'ok' | 'down' | 'empty' | 'hang'

/** A War API where each shard answers as given; unlisted shards are down. */
function fakeApi(answers: Partial<Record<ShardId, Answer>>): {
  fetchImpl: FetchLike
  calls: Array<string>
} {
  const calls: Array<string> = []
  const fetchImpl: FetchLike = (url, init) => {
    calls.push(url)
    const id = SHARDS.find((s) => url.startsWith(`${s.baseUrl}/`))!.id
    const answer = answers[id] ?? 'down'
    if (answer === 'hang') {
      return new Promise((_, reject) =>
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        ),
      )
    }
    const status = answer === 'down' ? 503 : 200
    const body = url.endsWith('/maps')
      ? answer === 'empty'
        ? []
        : ['DeadLandsHex']
      : { warId: `war-${id}` }
    return Promise.resolve({ status, json: () => Promise.resolve(body) })
  }
  return { fetchImpl, calls }
}

describe('shardPreference', () => {
  it('tries live shards before the Dev Branch', () => {
    expect(shardPreference('dev')).toEqual(['able', 'baker', 'charlie', 'dev'])
  })

  it('tries the current live shard first', () => {
    expect(shardPreference('charlie')).toEqual([
      'charlie',
      'able',
      'baker',
      'dev',
    ])
  })
})

describe('findWorkingShard', () => {
  const find = (current: ShardId, fetchImpl: FetchLike) =>
    findWorkingShard({ current, timeoutMs: 50, fetchImpl })

  it('keeps the current shard when it has data', async () => {
    const { fetchImpl } = fakeApi({ able: 'ok', baker: 'ok', charlie: 'ok' })
    expect(await find('charlie', fetchImpl)).toBe('charlie')
  })

  it('skips a shard answering 503 for the next live one', async () => {
    const { fetchImpl } = fakeApi({ baker: 'ok', dev: 'ok' })
    expect(await find('able', fetchImpl)).toBe('baker')
  })

  it('skips a shard with no regions or one that times out', async () => {
    const { fetchImpl } = fakeApi({ able: 'empty', baker: 'hang', dev: 'ok' })
    expect(await find('able', fetchImpl)).toBe('dev')
  })

  it('leaves the Dev Branch for a live shard once one works', async () => {
    const { fetchImpl } = fakeApi({ charlie: 'ok', dev: 'ok' })
    expect(await find('dev', fetchImpl)).toBe('charlie')
  })

  it('keeps the current shard when none has data', async () => {
    const { fetchImpl } = fakeApi({})
    expect(await find('baker', fetchImpl)).toBe('baker')
  })

  it('asks every shard only for its region list and war', async () => {
    const { fetchImpl, calls } = fakeApi({ able: 'ok' })
    await find('able', fetchImpl)
    expect(calls.sort()).toEqual(
      SHARDS.flatMap((s) => [
        `${hostOf(s.id)}/worldconquest/maps`,
        `${hostOf(s.id)}/worldconquest/war`,
      ]).sort(),
    )
  })
})
