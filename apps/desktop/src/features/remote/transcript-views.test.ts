import { describe, expect, it } from 'vitest'
import '@/lib/test-page'
import type { ChatItem } from '@/features/workspace/types'
import { transcriptPage } from './transcript-views'

const items = Array.from({ length: 10 }, (_, at): ChatItem => ({ id: `i${at}`, kind: 'assistant', text: `${at}` }))

const page = (from: Parameters<typeof transcriptPage>[2], limit: number) => {
  const result = transcriptPage(items, [], from, limit)
  return result.ok ? { ids: result.items.map(({ id }) => id), older: result.hasMore, newer: result.hasNewer } : null
}

describe('transcriptPage', () => {
  it('is the end of the transcript, or what comes before an item', () => {
    expect(page(null, 3)).toEqual({ ids: ['i7', 'i8', 'i9'], older: true, newer: false })
    expect(page({ type: 'before', itemId: 'i2' }, 5)).toEqual({ ids: ['i0', 'i1'], older: false, newer: true })
  })

  it('has the item it is around, with as much on both sides', () => {
    expect(page({ type: 'around', itemId: 'i5' }, 4)).toEqual({
      ids: ['i3', 'i4', 'i5', 'i6'],
      older: true,
      newer: true
    })
    expect(page({ type: 'around', itemId: 'i9' }, 4)).toEqual({
      ids: ['i6', 'i7', 'i8', 'i9'],
      older: true,
      newer: false
    })
    expect(page({ type: 'around', itemId: 'i0' }, 4)).toEqual({
      ids: ['i0', 'i1', 'i2', 'i3'],
      older: false,
      newer: true
    })
  })

  it('goes on after an item', () => {
    expect(page({ type: 'after', itemId: 'i7' }, 5)).toEqual({ ids: ['i8', 'i9'], older: true, newer: false })
    expect(page({ type: 'after', itemId: 'i9' }, 5)).toEqual({ ids: [], older: true, newer: false })
  })

  it('says when the item is gone', () => {
    expect(page({ type: 'around', itemId: 'gone' }, 5)).toBeNull()
  })

  it('names the request of an automation card, so a phone can open it', () => {
    const item: ChatItem = {
      id: 'pr1',
      kind: 'automationProposal',
      action: 'create',
      name: 'Nightly',
      sentence: 'Runs',
      details: [],
      status: 'asking',
      scheduleId: null
    }
    const result = transcriptPage([item], [], null, 1)
    expect(result.ok && result.items[0]).toMatchObject({ kind: 'notice', proposal: { id: 'pr1', status: 'asking' } })
  })
})
