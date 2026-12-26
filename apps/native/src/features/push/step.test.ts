import { describe, expect, it } from 'vitest'

import { type PushFacts, placeOf, pushIdOf, pushStep } from './step'

const ON: PushFacts = {
  wanted: true,
  granted: true,
  token: 'token-a',
  given: 'token-a',
  registered: true,
  registeredEvents: ['needsInput', 'finished'],
  events: ['finished', 'needsInput']
}

describe('pushStep', () => {
  it('leaves a desktop alone that has the same token and events', () => {
    expect(pushStep(ON)).toBe('none')
  })

  it('registers a new desktop, a changed token, other events and one that lost the token', () => {
    expect(pushStep({ ...ON, registered: false, given: null, registeredEvents: [] })).toBe('register')
    expect(pushStep({ ...ON, token: 'token-b' })).toBe('register')
    expect(pushStep({ ...ON, events: ['finished'] })).toBe('register')
    expect(pushStep({ ...ON, registered: false })).toBe('register')
  })

  it('keeps the token when every event is off', () => {
    expect(pushStep({ ...ON, events: [] })).toBe('register')
    expect(pushStep({ ...ON, events: [], registeredEvents: [] })).toBe('none')
  })

  it('unregisters when it is off or the phone refuses, and only then', () => {
    expect(pushStep({ ...ON, wanted: false })).toBe('unregister')
    expect(pushStep({ ...ON, granted: false })).toBe('unregister')
    expect(pushStep({ ...ON, wanted: false, registered: false })).toBe('none')
  })

  it('waits while there is no token', () => {
    expect(pushStep({ ...ON, token: null, registered: false })).toBe('none')
  })
})

describe('pushIdOf', () => {
  it('takes an id and nothing else', () => {
    expect(pushIdOf({ id: '4f0c2b7a9e' })).toBe('4f0c2b7a9e')
    for (const data of [null, undefined, 'id', {}, { id: 4 }, { id: '' }, { id: 'a/b' }, { id: 'x'.repeat(200) }])
      expect(pushIdOf(data)).toBeNull()
  })
})

describe('placeOf', () => {
  it('goes to what the desktop names and to the list for anything else', () => {
    expect(placeOf({ type: 'thread', threadId: 't' })).toEqual({ type: 'thread', threadId: 't' })
    expect(placeOf({ type: 'jobs' })).toEqual({ type: 'jobs' })
    expect(placeOf(null)).toEqual({ type: 'list' })
    expect(placeOf({ type: 'later' } as never)).toEqual({ type: 'list' })
  })
})
