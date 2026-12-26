import type { ResultFor, ThreadHit, ThreadSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { SEARCH_START, needsMore, skipSource, takePage } from '@/features/search/paging'

const hit = (id: string, ...items: string[]): ThreadHit => ({
  thread: { id } as ThreadSummary,
  archived: false,
  titleMatch: false,
  matches: items.map((itemId) => ({ itemId, by: 'user', before: '', text: 'x', after: '' })),
  more: false
})

const page = (patch: Partial<ResultFor<'searchThreads'>>): ResultFor<'searchThreads'> => ({
  type: 'searchThreads',
  hits: [],
  nextCursor: null,
  environments: [],
  ...patch
})

describe('searching all messages', () => {
  it('goes on over pages without a match until something shows', () => {
    const empty = takePage(SEARCH_START, page({ nextCursor: 'a' }))
    expect(needsMore(SEARCH_START, empty)).toBe(true)
    const stillEmpty = takePage(empty, page({ nextCursor: 'b' }))
    expect(needsMore(SEARCH_START, stillEmpty)).toBe(true)
    const found = takePage(stillEmpty, page({ hits: [hit('t1', 'i1')], nextCursor: 'c' }))
    expect(needsMore(SEARCH_START, found)).toBe(false)
    expect(found.sources[0]?.cursor).toBe('c')
  })

  it('ends without a match when nothing is left', () => {
    expect(needsMore(SEARCH_START, takePage(SEARCH_START, page({})))).toBe(false)
  })

  it('puts more matches of a thread under the ones it has', () => {
    const first = takePage(SEARCH_START, page({ hits: [hit('t1', 'i1'), hit('t2', 'i5')], nextCursor: 'a' }))
    const second = takePage(first, page({ hits: [hit('t1', 'i1', 'i2')] }))
    expect(second.hits.map(({ thread, matches }) => [thread.id, matches.map(({ itemId }) => itemId)])).toEqual([
      ['t1', ['i1', 'i2']],
      ['t2', ['i5']]
    ])
    expect(needsMore(first, second)).toBe(false)
  })

  it('searches the other computers once after this one, and names one that fails', () => {
    const environments = [
      { environmentId: 'e1', name: 'studio' },
      { environmentId: 'e2', name: 'server' }
    ]
    const first = takePage(SEARCH_START, page({ environments, nextCursor: 'a' }))
    const main = takePage(first, page({ environments }))
    expect(main.sources.map(({ environmentId }) => environmentId)).toEqual(['e1', 'e2'])
    const skipped = skipSource(main)
    expect(skipped.failed).toEqual(['studio'])
    expect(needsMore(main, skipped)).toBe(true)
    expect(takePage(skipped, page({ hits: [hit('t9')] })).sources).toEqual([])
  })

  it('does not leave out this desktop itself', () => {
    expect(skipSource(SEARCH_START)).toBe(SEARCH_START)
  })
})
