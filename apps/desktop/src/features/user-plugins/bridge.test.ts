import { afterEach, describe, expect, it, vi } from 'vitest'
import { listenToFrame, readMessage } from './bridge'

describe('messages from a frame', () => {
  it('reads a call and gives its arguments as text', () => {
    expect(readMessage({ mood: 1, id: 1, call: 'files.read', args: { path: 'a.ts' } })).toEqual({
      type: 'call',
      id: 1,
      call: 'files.read',
      args: '{"path":"a.ts"}'
    })
    expect(readMessage({ mood: 1, ready: true })).toEqual({ type: 'ready' })
  })

  it.each([
    null,
    'text',
    [],
    {},
    { id: 1, call: 'context' },
    { mood: 2, id: 1, call: 'context' },
    { mood: 1, call: 'context' },
    { mood: 1, id: '1', call: 'context' },
    { mood: 1, id: 1.5, call: 'context' }
  ])('ignores what is not a message of the bridge: %j', (data) => {
    expect(readMessage(data)).toBeNull()
  })

  it('refuses a call it cannot pass on', () => {
    const refused = { type: 'refused', id: 1 }
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    expect(readMessage({ mood: 1, id: 1, call: 7 })).toEqual(refused)
    expect(readMessage({ mood: 1, id: 1, call: 'x'.repeat(65) })).toEqual(refused)
    expect(readMessage({ mood: 1, id: 1, call: 'run', args: ['a'] })).toEqual(refused)
    expect(readMessage({ mood: 1, id: 1, call: 'run', args: cycle })).toEqual(refused)
    expect(readMessage({ mood: 1, id: 1, call: 'run', args: { n: 1n } })).toEqual(refused)
    expect(readMessage({ mood: 1, id: 1, call: 'run', args: { stdin: 'x'.repeat(1024 * 1024) } })).toEqual(refused)
  })

  it('reads the answer to a ping', () => {
    expect(readMessage({ mood: 1, pong: 3 })).toEqual({ type: 'pong', ping: 3 })
    expect(readMessage({ mood: 1, pong: '3' })).toBeNull()
  })

  it('does not let the message say which plugin it is from', () => {
    const message = readMessage({ mood: 1, id: 1, call: 'context', plugin: 'other', args: {} })
    expect(message).toEqual({ type: 'call', id: 1, call: 'context', args: '{}' })
  })
})

describe('frames', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('get only the messages their own window sent', () => {
    const target = new EventTarget()
    vi.stubGlobal('window', target)
    const send = (source: unknown) => target.dispatchEvent(Object.assign(new Event('message'), { source }))
    const [one, two, stranger] = [{}, {}, {}] as [Window, Window, Window]
    const [first, second] = [vi.fn(), vi.fn()]
    const stopFirst = listenToFrame(one, first)
    const stopSecond = listenToFrame(two, second)
    send(one)
    send(stranger)
    send(null)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    stopFirst()
    send(one)
    expect(first).toHaveBeenCalledTimes(1)
    stopSecond()
  })
})
