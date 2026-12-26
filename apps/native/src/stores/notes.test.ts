import { beforeEach, describe, expect, it } from 'vitest'

import { type ReviewNote, removeNotes, saveNote, setAllNotes, useNotes } from './notes'

const note = (id: string, text = id): ReviewNote => ({
  id,
  path: 'a.ts',
  side: 'new',
  from: 1,
  to: 1,
  quote: ['x'],
  text,
  scope: { scope: 'thread' }
})

describe('notes store', () => {
  beforeEach(() => setAllNotes('desktop', {}))

  it('collects notes per thread and replaces an edited one in place', () => {
    saveNote('t1', note('a'))
    saveNote('t1', note('b'))
    saveNote('t2', note('c'))
    saveNote('t1', note('a', 'edited'))
    expect(useNotes.getState().notes.t1?.map((item) => item.text)).toEqual(['edited', 'b'])
    expect(useNotes.getState().notes.t2).toHaveLength(1)
  })

  it('removes only the named notes and forgets a thread without any', () => {
    saveNote('t1', note('a'))
    saveNote('t1', note('b'))
    removeNotes('t1', ['a'])
    expect(useNotes.getState().notes.t1?.map((item) => item.id)).toEqual(['b'])
    removeNotes('t1', ['b'])
    expect(useNotes.getState().notes).toEqual({})
  })
})
