import type { ChatItemView } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import { appendItem, resetTranscripts, seedTranscript, setTail, useTranscripts } from './transcripts'

const user = (id: string, text = id): ChatItemView => ({ kind: 'user', id, text, imageCount: 0 })
const assistant = (id: string, text = id): ChatItemView => ({ kind: 'assistant', id, text })

const items = (key: string) => useTranscripts.getState().transcripts[key]?.items

describe('seedTranscript', () => {
  beforeEach(() => resetTranscripts())

  it('shows the prompt at once, then the first fetch replaces the seed', () => {
    seedTranscript('t1', user('local:t1', 'Fix the login'))
    expect(useTranscripts.getState().transcripts.t1?.loading).toBe(false)
    expect(items('t1')).toEqual([user('local:t1', 'Fix the login')])
    setTail('t1', [user('u1', 'Fix the login')], false, 'e1')
    expect(items('t1')).toEqual([user('u1', 'Fix the login')])
  })

  it('keeps items that arrived on top of the seed after the fetched ones', () => {
    seedTranscript('t1', user('local:t1'))
    appendItem('t1', user('u1'))
    appendItem('t1', assistant('a1', 'Hel'))
    setTail('t1', [user('u1')], false, 'e1')
    expect(items('t1')).toEqual([user('u1'), assistant('a1', 'Hel')])
  })

  it('never replaces a transcript that already has items', () => {
    setTail('t1', [user('u1')], false, 'e1')
    seedTranscript('t1', user('local:t1'))
    expect(items('t1')).toEqual([user('u1')])
  })
})
