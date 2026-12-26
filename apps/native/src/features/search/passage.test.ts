import type { ChatItemView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { addNewer, addOlder, passageOf, passageRows, rowHolds } from '@/features/search/passage'

const user = (id: string) => ({ kind: 'user', id, text: id, imageCount: 0, at: 0 }) as unknown as ChatItemView
const reply = (id: string) => ({ kind: 'assistant', id, text: id, at: 0 }) as unknown as ChatItemView
const ids = (items: readonly ChatItemView[]) => items.map(({ id }) => id)

describe('a passage around a match', () => {
  const start = passageOf({ items: [user('i4'), reply('i5')], hasMore: true, hasNewer: true })

  it('grows on both sides without repeating an item', () => {
    const older = addOlder(start, { items: [user('i2'), reply('i3'), user('i4')], hasMore: false })
    expect(ids(older.items)).toEqual(['i2', 'i3', 'i4', 'i5'])
    expect(older).toMatchObject({ hasOlder: false, hasNewer: true })
    const newer = addNewer(older, { items: [reply('i5'), user('i6')], hasMore: true, hasNewer: false })
    expect(ids(newer.items)).toEqual(['i2', 'i3', 'i4', 'i5', 'i6'])
    expect(newer).toMatchObject({ hasOlder: false, hasNewer: false })
  })

  it('is at the newest message when an older desktop says nothing about it', () => {
    expect(passageOf({ items: [], hasMore: false }).hasNewer).toBe(false)
  })

  it('shows the rows oldest first and finds the one with the match', () => {
    const rows = passageRows([user('i1'), reply('i2'), user('i3'), reply('i4')])
    expect(rows.map(({ id }) => id)).toEqual(['i1', 'i2', 'i3', 'i4'])
    expect(rows.findIndex((row) => rowHolds(row, 'i3'))).toBe(2)
  })
})
