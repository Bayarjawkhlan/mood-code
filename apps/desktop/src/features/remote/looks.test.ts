import { afterEach, describe, expect, it, vi } from 'vitest'
import '@/lib/test-page'
import { LOOKS_KEPT, LOOK_KEPT_MS } from './constants'
import { fingerprintOf } from './fingerprint'
import { lookShelf } from './looks'

afterEach(() => vi.useRealTimers())

describe('lookShelf', () => {
  it('gives a look back only for what it was about', () => {
    const shelf = lookShelf()
    const id = shelf.put('project a', 'facts')
    expect(shelf.find(id, 'project a')).toBe('facts')
    expect(shelf.find(id, 'project b')).toBeNull()
    expect(shelf.find('other', 'project a')).toBeNull()
  })

  it('gives what must not happen twice only once, and never for something else', () => {
    const shelf = lookShelf()
    const id = shelf.put('merge a', 'facts')
    expect(shelf.take(id, 'merge b')).toBeNull()
    expect(shelf.take(id, 'merge a')).toBe('facts')
    expect(shelf.take(id, 'merge a')).toBeNull()
  })

  it('forgets one that is old or that many came after', () => {
    vi.useFakeTimers()
    const shelf = lookShelf()
    const old = shelf.put('a', '1')
    vi.advanceTimersByTime(LOOK_KEPT_MS + 1)
    expect(shelf.find(old, 'a')).toBeNull()
    const first = shelf.put('a', '2')
    for (let count = 0; count < LOOKS_KEPT; count++) shelf.put('b', '')
    expect(shelf.find(first, 'a')).toBeNull()
  })
})

describe('fingerprintOf', () => {
  it('is the start of a SHA-256', async () => {
    expect(await fingerprintOf('hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e')
  })
})
