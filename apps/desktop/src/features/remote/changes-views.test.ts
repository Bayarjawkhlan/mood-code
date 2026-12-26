import { describe, expect, it } from 'vitest'
import type { FileSnapshot, UserItem } from '@/features/workspace/types'
import { spanOf, toChangesView } from './changes-views'

const prompt = (id: string, fileSnapshot: FileSnapshot, hasEnd = false): UserItem => ({
  id,
  kind: 'user',
  text: id,
  images: [],
  messageId: id,
  fileSnapshot,
  by: 'owner',
  ...(hasEnd && { changes: { files: 1, added: 1, removed: 0 } })
})

const turn = (number: number): FileSnapshot => ({ kind: 'turn', turn: number })

const items = [
  prompt('imported', { kind: 'none' }),
  prompt('a', turn(1), true),
  prompt('b', turn(2)),
  prompt('c', turn(3))
]

describe('spanOf', () => {
  it('measures a turn by its end, else by the next turn, else by the folder', () => {
    expect(spanOf(items, { type: 'turn', turn: 1 })).toEqual({
      from: { type: 'turn', turn: 1 },
      to: { type: 'end', turn: 1 },
      key: 'a:end:1:1:0'
    })
    expect(spanOf(items, { type: 'turn', turn: 2 })).toEqual({
      from: { type: 'turn', turn: 2 },
      to: { type: 'turn', turn: 3 },
      key: 'b:c'
    })
    expect(spanOf(items, { type: 'turn', turn: 3 })).toEqual({
      from: { type: 'turn', turn: 3 },
      to: { type: 'now' },
      key: null
    })
  })

  it('starts the whole thread at its first snapshot', () => {
    expect(spanOf(items, { type: 'thread' })).toEqual({
      from: { type: 'turn', turn: 1 },
      to: { type: 'now' },
      key: null
    })
  })

  it('says why there is nothing to compare', () => {
    expect(spanOf(items, { type: 'turn', turn: 0 })).toEqual({ problem: 'noSnapshot' })
    expect(spanOf([prompt('x', { kind: 'notGitRepo' })], { type: 'thread' })).toEqual({ problem: 'noRepo' })
    expect(spanOf([], { type: 'uncommitted' })).toEqual({ from: { type: 'head' }, to: { type: 'now' }, key: null })
  })
})

describe('toChangesView', () => {
  it('marks binary files, keeps old paths and counts what was left out', () => {
    const view = toChangesView(
      {
        fromTree: 'aa',
        toTree: 'bb',
        files: [
          { path: 'b.ts', oldPath: 'a.ts', change: 'renamed', added: 0, removed: 0 },
          { path: 'logo.png', oldPath: null, change: 'added', added: null, removed: null }
        ],
        total: 5,
        added: 9,
        removed: 2,
        tooLarge: 1
      },
      true
    )
    expect(view).toEqual({
      files: [
        { path: 'b.ts', oldPath: 'a.ts', change: 'renamed', added: 0, removed: 0, binary: false },
        { path: 'logo.png', change: 'added', added: null, removed: null, binary: true }
      ],
      total: 5,
      added: 9,
      removed: 2,
      omitted: 3,
      tooLarge: 1,
      live: true
    })
  })
})
