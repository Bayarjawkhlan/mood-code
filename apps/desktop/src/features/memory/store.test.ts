import { beforeEach, describe, expect, it } from 'vitest'
import { memorySnapshot, useMemory } from './store'

describe('a note opened full page from the graph', () => {
  const store = () => useMemory.getState()

  beforeEach(() => {
    useMemory.setState(useMemory.getInitialState())
    store().setView('graph')
    store().selectNote('me/a', 'me')
    store().setFullPage(true)
  })

  it('leaves the remembered view on the graph', () => {
    expect(store().isFullPage).toBe(true)
    expect(memorySnapshot().view).toBe('graph')
  })

  it('ends when the note closes, a view is picked or the page opens again', () => {
    for (const end of [() => store().closeNote(), () => store().setView('graph'), () => store().markPageOpened(1)]) {
      store().setFullPage(true)
      end()
      expect(store().isFullPage).toBe(false)
    }
  })
})
