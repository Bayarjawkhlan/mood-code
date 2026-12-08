import { describe, expect, it } from 'vitest'
import { buildReviewPrompt, diffHunks, githubReview, reanchorNote, splitLines } from './notes'
import type { ReviewNote } from './types'

const note = (patch: Partial<ReviewNote>): ReviewNote => ({
  id: 'n1',
  path: 'src/a.ts',
  side: 'new',
  from: 2,
  to: 3,
  quote: ['const b = 2', 'const c = 3'],
  text: 'Merge these',
  outdated: false,
  createdAt: 1,
  ...patch
})

describe('reanchorNote', () => {
  const lines = ['const a = 1', 'const b = 2', 'const c = 3', 'const d = 4']

  it('keeps a note whose lines still match', () => {
    const kept = note({})
    expect(reanchorNote(kept, lines)).toBe(kept)
  })

  it('follows lines added above the quote', () => {
    expect(reanchorNote(note({}), ['// header', '', ...lines])).toMatchObject({ from: 4, to: 5, outdated: false })
  })

  it('follows lines removed above the quote', () => {
    expect(reanchorNote(note({}), lines.slice(1))).toMatchObject({ from: 1, to: 2, outdated: false })
  })

  it('picks the copy nearest to where the note was', () => {
    const doubled = ['const b = 2', 'const c = 3', 'x', 'x', 'x', 'const b = 2', 'const c = 3']
    expect(reanchorNote(note({ from: 5, to: 6 }), doubled)).toMatchObject({ from: 6, to: 7 })
  })

  it('marks the note outdated and keeps its range when the lines changed', () => {
    const changed = ['const a = 1', 'const b = 20', 'const c = 3']
    expect(reanchorNote(note({}), changed)).toMatchObject({ from: 2, to: 3, outdated: true, text: 'Merge these' })
  })

  it('clears outdated when the quoted lines come back', () => {
    expect(reanchorNote(note({ outdated: true }), lines)).toMatchObject({ outdated: false })
  })

  it('treats a shorter file as changed lines', () => {
    expect(reanchorNote(note({ from: 4, to: 5, quote: ['a', 'b'] }), ['a'])).toMatchObject({ outdated: true })
  })

  it('splits CRLF text into plain lines', () => {
    expect(splitLines('a\r\nb\n')).toEqual(['a', 'b', ''])
  })
})

describe('buildReviewPrompt', () => {
  it('writes an intro, then each note with its place, quote and text, ordered by file and line', () => {
    const notes = [
      note({ id: 'b', path: 'src/b.ts', from: 7, to: 7, quote: ['return x'], text: 'Handle null' }),
      note({ id: 'a', text: '  Merge these  ' })
    ]
    expect(buildReviewPrompt(notes, { kind: 'local' })).toBe(
      [
        'Here are my review notes on your changes. Please address each one.',
        '1. `src/a.ts:2-3`\n```\nconst b = 2\nconst c = 3\n```\nMerge these',
        '2. `src/b.ts:7`\n```\nreturn x\n```\nHandle null'
      ].join('\n\n')
    )
  })

  it('names the pull request and marks old-side and outdated notes', () => {
    const notes = [note({ side: 'old', outdated: true, from: 4, to: 4, quote: ['x'], text: 'Why removed?' })]
    expect(buildReviewPrompt(notes, { kind: 'pr', repo: 'o/r', number: 12 })).toBe(
      [
        'Here are my review notes on pull request o/r#12. Please address each one.',
        '1. `src/a.ts:4` (in the version before the change; outdated: these lines have changed since the note was ' +
          'written)\n```\nx\n```\nWhy removed?'
      ].join('\n\n')
    )
  })

  it('makes the fence longer than any backtick run in the quote', () => {
    const prompt = buildReviewPrompt([note({ from: 1, to: 1, quote: ['const md = "```js"'] })], { kind: 'local' })
    expect(prompt).toContain('````\nconst md = "```js"\n````')
  })
})

describe('diffHunks', () => {
  it('covers each change with three lines of context on both sides', () => {
    const original = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n')
    const modified = original.replace('line 10', 'line ten')
    expect(diffHunks(original, modified)).toEqual({ old: [{ from: 7, to: 13 }], new: [{ from: 7, to: 13 }] })
  })

  it('merges changes whose context touches', () => {
    const original = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n')
    const modified = original.replace('line 3\n', 'line three\n').replace('line 9\n', 'line nine\n')
    expect(diffHunks(original, modified).new).toEqual([{ from: 1, to: 12 }])
  })
})

describe('githubReview', () => {
  const original = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n')
  const modified = original.replace('line 10\n', 'line ten\n')
  const versions = new Map([['src/a.ts', { original, modified }]])

  it('turns notes inside a hunk into line comments', () => {
    const inHunk = note({ from: 9, to: 11, quote: ['line 9', 'line ten', 'line 11'], text: 'Rename' })
    const onOld = note({ id: 'o', side: 'old', from: 10, to: 10, quote: ['line 10'], text: 'Keep this' })
    expect(githubReview([inHunk, onOld], versions)).toEqual({
      comments: [
        { path: 'src/a.ts', side: 'RIGHT', startLine: 9, line: 11, body: 'Rename' },
        { path: 'src/a.ts', side: 'LEFT', startLine: 10, line: 10, body: 'Keep this' }
      ],
      body: ''
    })
  })

  it('puts notes outside the diff, outdated or on unknown files in the body', () => {
    const far = note({ from: 25, to: 25, quote: ['line 25'], text: 'Far away' })
    const stale = note({ id: 's', from: 10, to: 10, quote: ['line 10'], text: 'Stale', outdated: true })
    const unknown = note({ id: 'u', path: 'other.ts', from: 1, to: 1, quote: ['a'], text: 'Other' })
    const review = githubReview([far, stale, unknown], versions)
    expect(review.comments).toEqual([])
    expect(review.body).toBe(
      ['`other.ts:1`\n> a\n\nOther', '`src/a.ts:10`\n> line 10\n\nStale', '`src/a.ts:25`\n> line 25\n\nFar away'].join(
        '\n\n'
      )
    )
  })
})
