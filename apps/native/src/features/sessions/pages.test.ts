import type { ResultFor, SessionView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { firstPage, nextPage, refreshed } from '@/features/sessions/pages'

const session = (id: string) => ({ source: 'claude', id }) as SessionView
const page = (ids: string[], total: number, hasMore: boolean, indexing = true): ResultFor<'searchSessions'> => ({
  type: 'searchSessions',
  sessions: ids.map(session),
  counts: [],
  total,
  hasMore,
  indexing
})
const ids = ({ sessions }: { sessions: readonly SessionView[] }) => sessions.map(({ id }) => id)

describe('the list of sessions', () => {
  it('does not repeat a session that moved down while more were found', () => {
    const list = nextPage(firstPage(page(['a', 'b'], 5, true)), page(['b', 'c'], 6, true))
    expect(ids(list)).toEqual(['a', 'b', 'c'])
    expect(list.next).toBe(4)
  })

  it('puts what was found meanwhile on top and keeps the pages below', () => {
    const list = nextPage(firstPage(page(['a', 'b'], 4, true)), page(['c', 'd'], 4, false))
    const now = refreshed(list, page(['new', 'a'], 6, true, false))
    expect(ids(now)).toEqual(['new', 'a', 'b', 'c', 'd'])
    expect(now).toMatchObject({ total: 6, hasMore: true, indexing: false, next: 5 })
  })
})
