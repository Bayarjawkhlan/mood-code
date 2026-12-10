import type { ChatItemView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { firstTurnSubagentIndex } from './utils'

const user = (id: string): ChatItemView => ({ kind: 'user', id, text: '', imageCount: 0 })
const reply = (id: string): ChatItemView => ({ kind: 'assistant', id, text: '' })
const sub = (id: string, subKind: 'subagent' | 'side' = 'subagent'): ChatItemView => ({
  kind: 'subThread',
  id,
  subThreadId: id,
  subKind,
  title: id,
  status: 'running'
})

describe('firstTurnSubagentIndex', () => {
  it('finds the oldest subagent of the current turn in newest-first data', () => {
    expect(firstTurnSubagentIndex([reply('a2'), sub('s2'), sub('s1'), reply('a1'), user('u2'), sub('old')])).toBe(2)
  })

  it('skips side chats and earlier turns', () => {
    expect(firstTurnSubagentIndex([sub('side', 'side'), reply('a'), user('u'), sub('old')])).toBeNull()
  })

  it('is null for an empty transcript', () => {
    expect(firstTurnSubagentIndex([])).toBeNull()
  })
})
