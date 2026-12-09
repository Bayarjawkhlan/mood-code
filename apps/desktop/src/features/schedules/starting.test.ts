import { describe, expect, it } from 'vitest'
import { isStarting, startOnce } from './starting'

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('startOnce', () => {
  it('refuses a second start of the same schedule while the first is in flight', async () => {
    const gate = deferred<string>()
    let calls = 0
    const start = () => {
      calls += 1
      return gate.promise
    }
    const first = startOnce('s1', start)
    expect(isStarting('s1')).toBe(true)
    await expect(startOnce('s1', start)).resolves.toBeNull()
    gate.resolve('thread-1')
    await expect(first).resolves.toBe('thread-1')
    expect(calls).toBe(1)
    expect(isStarting('s1')).toBe(false)
  })

  it('lets other schedules start meanwhile', async () => {
    const gate = deferred<string>()
    const first = startOnce('a', () => gate.promise)
    await expect(startOnce('b', () => Promise.resolve('b-thread'))).resolves.toBe('b-thread')
    gate.resolve('a-thread')
    await first
  })

  it('clears the schedule when its start throws', async () => {
    await expect(startOnce('s2', () => Promise.reject(new Error('no files')))).rejects.toThrow('no files')
    expect(isStarting('s2')).toBe(false)
  })
})
