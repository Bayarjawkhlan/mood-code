import { beforeEach, describe, expect, it } from 'vitest'

import { resetComposer, setChoice, setQueue, setSuggestions, useComposer, withModel } from './composer'

describe('composer store', () => {
  beforeEach(() => resetComposer())

  it('replaces the whole queue of one thread', () => {
    setQueue('t1', [{ id: 'a', text: 'first', imageCount: 0 }])
    setQueue('t2', [{ id: 'b', text: 'other', imageCount: 1 }])
    setQueue('t1', [])
    expect(useComposer.getState().queues).toEqual({ t1: [], t2: [{ id: 'b', text: 'other', imageCount: 1 }] })
  })

  it('keeps suggestions per thread and forgets everything on a reset', () => {
    setSuggestions('t1', ['Go ahead'])
    expect(useComposer.getState().suggestions.t1).toEqual(['Go ahead'])
    resetComposer()
    expect(useComposer.getState().suggestions).toEqual({})
  })

  it('changes the model without touching the access level', () => {
    const choice = { providerId: 'claude', model: 'opus', effort: 'high', access: 'supervised' as const }
    setChoice('t1', withModel(choice, { providerId: 'claude', model: 'haiku', effort: null }))
    expect(useComposer.getState().choices.t1).toEqual({ ...choice, model: 'haiku', effort: null })
  })
})
