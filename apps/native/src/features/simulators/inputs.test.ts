import type { SimulatorInput } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { MAX_WAITING, type SentInput, addInput, dropWaiting, endInput, linkOf, nextInput, startInput } from './inputs'

const HOME: SimulatorInput = { type: 'key', key: 'home' }
const queueOf = (count: number): SentInput[] =>
  Array.from({ length: count }, (_, id) => ({ id, input: HOME, startedAt: null }))

describe('the queue of inputs', () => {
  it('takes no more than the desktop lets wait', () => {
    expect(addInput(queueOf(MAX_WAITING - 1), 99, HOME)).toHaveLength(MAX_WAITING)
    expect(addInput(queueOf(MAX_WAITING), 99, HOME)).toBeNull()
  })

  it('sends the next one only when the last is done', () => {
    const queue = queueOf(2)
    expect(nextInput(queue)?.id).toBe(0)
    const sent = startInput(queue, 0, 500)
    expect(nextInput(sent)).toBeNull()
    expect(nextInput(endInput(sent, 0, false))?.id).toBe(1)
  })

  it('forgets the rest after a failure, and what waits when asked to', () => {
    const sent = startInput(queueOf(3), 0, 500)
    expect(endInput(sent, 0, true)).toEqual([])
    expect(dropWaiting(sent).map(({ id }) => id)).toEqual([0])
  })
})

describe('linkOf', () => {
  it('completes an address and keeps an app’s own link', () => {
    expect(linkOf(' example.com/a?b=1 ')).toBe('https://example.com/a?b=1')
    expect(linkOf('localhost:3000')).toBe('http://localhost:3000')
    expect(linkOf('192.168.1.20:8081/x')).toBe('http://192.168.1.20:8081/x')
    expect(linkOf('myapp://settings')).toBe('myapp://settings')
    expect(linkOf('http://a.b')).toBe('http://a.b')
  })

  it('refuses what is no link', () => {
    for (const text of ['', 'hello', 'two words.com', 'https://a b.com']) expect(linkOf(text)).toBeNull()
  })
})
