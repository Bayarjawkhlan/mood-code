import { describe, expect, it } from 'vitest'
import type { ChatItem, UserItem } from '@/features/workspace/types'
import { firstPromptOf, snapshotRefOf, snapshotTurnOf } from './snapshots'

const user = (id: string): UserItem => ({
  id,
  kind: 'user',
  text: id,
  images: [],
  messageId: id,
  fileSnapshot: { kind: 'none' }
})

const reply = (id: string): ChatItem => ({ id, kind: 'assistant', text: id })

describe('snapshotTurnOf', () => {
  it('numbers prompts from zero and skips other items', () => {
    const items = [user('a'), reply('r1'), user('b'), reply('r2'), user('c')]
    expect(snapshotTurnOf(items, 'a')).toBe(0)
    expect(snapshotTurnOf(items, 'b')).toBe(1)
    expect(snapshotTurnOf(items, 'c')).toBe(2)
  })

  it('reuses a rewound number for the next prompt', () => {
    const rewound = [user('a'), reply('r1'), user('d')]
    expect(snapshotTurnOf(rewound, 'd')).toBe(1)
  })
})

describe('snapshotRefOf', () => {
  it('maps turn snapshots and legacy checkpoints to their refs', () => {
    expect(snapshotRefOf({ kind: 'turn', turn: 3 })).toEqual({ type: 'turn', turn: 3 })
    expect(snapshotRefOf({ kind: 'taken', turnId: 'm1' })).toEqual({ type: 'checkpoint', turnId: 'm1' })
    expect(snapshotRefOf({ kind: 'none' })).toBeNull()
    expect(snapshotRefOf({ kind: 'notGitRepo' })).toBeNull()
  })
})

describe('firstPromptOf', () => {
  it('finds the first prompt or nothing', () => {
    expect(firstPromptOf([reply('r'), user('a'), user('b')])?.id).toBe('a')
    expect(firstPromptOf([reply('r')])).toBeNull()
  })
})
