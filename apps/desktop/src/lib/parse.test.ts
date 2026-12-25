import { describe, expect, it } from 'vitest'
import { isAbsolutePath, parseEditFields, parseTurn } from './parse'

describe('parseTurn', () => {
  it('reads a recorded turn', () => {
    const turn = { durationMs: 96_000, status: 'done', costUsd: 0.12 }
    expect(parseTurn(turn)).toEqual(turn)
    expect(parseTurn({ durationMs: 5, status: 'stopped' })).toEqual({ durationMs: 5, status: 'stopped', costUsd: null })
  })

  it('drops a missing or broken record', () => {
    expect(parseTurn(undefined)).toBeNull()
    expect(parseTurn({ durationMs: 'long', status: 'done' })).toBeNull()
    expect(parseTurn({ durationMs: 5, status: 'exploded' })).toBeNull()
  })
})

describe('isAbsolutePath', () => {
  it('knows the native paths of every system', () => {
    for (const path of ['/Users/me/app', 'C:\\Users\\me', 'd:/work', '\\\\server\\share'])
      expect(isAbsolutePath(path)).toBe(true)
    for (const path of ['', 'src/a.ts', '../x', 'C:file', 'moodenv://e1/x', null])
      expect(isAbsolutePath(path)).toBe(false)
  })
})

describe('parseEditFields', () => {
  it('adds nothing to a tool saved before edits were kept', () => {
    expect(parseEditFields({ id: 't', kind: 'tool', name: 'Edit', output: 'ok' })).toEqual({})
  })

  it('reads edits, including one too big to keep, and their line counts', () => {
    const edits = [
      { path: 'a.ts', oldText: 'a', newText: 'b' },
      { path: 'big.ts', oldText: null, newText: null }
    ]
    expect(parseEditFields({ edits: [...edits, { oldText: 'no path' }], added: 1, removed: 0 })).toEqual({
      edits,
      added: 1,
      removed: 0
    })
  })

  it('drops counts that are not whole, non-negative numbers', () => {
    expect(parseEditFields({ added: -1, removed: 1.5 })).toEqual({})
  })
})
