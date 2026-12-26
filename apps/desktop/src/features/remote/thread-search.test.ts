import { beforeEach, describe, expect, it } from 'vitest'
import type { Outcome, ThreadSummary } from '@mood-code/protocol'
import '@/lib/test-page'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Thread } from '@/features/workspace/types'
import { phraseOf, readCursor, searchPage, searchThreads, stopThreadSearch } from './thread-search'
import type { SearchLimits } from './thread-search'

const user = (id: string, text: string): ChatItem => ({
  id,
  kind: 'user',
  text,
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' }
})

const assistant = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', text })

const addThread = (title: string, at: number, patch: Partial<Thread> = {}) => {
  const { id } = useWorkspace.getState().createThread(null, 'claude', null)
  useWorkspace.getState().updateThread(id, { title, createdAt: at, updatedAt: at, lastTurnEndedAt: at, ...patch })
  return id
}

const limits: SearchLimits = { limit: 20, pageMs: 10_000, pause: () => Promise.resolve(true), now: () => 0 }

const threadsNow = () => useWorkspace.getState().threads

const page = (query: string, after: string | null = null, patch: Partial<SearchLimits> = {}) => {
  const phrase = phraseOf(query)
  if (!phrase) throw new Error('No phrase')
  return searchPage(threadsNow(), phrase, after === null ? null : readCursor(after), { ...limits, ...patch })
}

const summaryOf = (thread: Thread) => ({ id: thread.id, title: thread.title }) as ThreadSummary

const search = (
  query: string,
  patch: { cursor?: string; limit?: number; environmentId?: string; client?: string } = {}
) => searchThreads({ type: 'searchThreads', query, ...patch }, 'phone', summaryOf)

const resultOf = (outcome: Outcome) => {
  if (outcome.status !== 'ok' || outcome.result.type !== 'searchThreads') throw new Error(JSON.stringify(outcome))
  return outcome.result
}

const codeOf = (outcome: Outcome) => (outcome.status === 'error' ? outcome.error.code : 'ok')

beforeEach(() => useWorkspace.setState({ threads: [], projects: [] }))

describe('searchPage', () => {
  it('has titles first, then messages, each from the newest thread', async () => {
    const inText = addThread('Other', 9, { items: [assistant('i1', 'The CSV  export is ready.')] })
    const old = addThread('A csv export', 1)
    const fresh = addThread('CSV Export again', 5)
    const { found, next } = await page('csv export')
    expect(found.map(({ thread, isTitle }) => [thread.id, isTitle])).toEqual([
      [fresh, true],
      [old, true],
      [inText, false]
    ])
    expect(next).toBeNull()
  })

  it('says where the match is, the newest message first, and that there are more', async () => {
    const items = [
      ...Array.from({ length: 5 }, (_, at) => user(`u${at}`, `needle ${at}`)),
      assistant('last', 'a needle')
    ]
    addThread('T', 1, { items })
    const [hit] = (await page('needle')).found
    expect(hit?.matches.map(({ itemId, by }) => [itemId, by])).toEqual([
      ['last', 'assistant'],
      ['u4', 'user'],
      ['u3', 'user']
    ])
    expect(hit?.more).toBe(true)
    expect(hit?.matches[0]).toMatchObject({ before: 'a ', text: 'needle', after: '' })
  })

  it('finds what a sub-agent wrote and names it', async () => {
    const sub = { id: 'sub', items: [assistant('s1', 'needle')] } as unknown as Thread['subThreads'][number]
    addThread('T', 1, { subThreads: [sub] })
    expect((await page('needle')).found[0]?.matches).toMatchObject([{ itemId: 's1', subThreadId: 'sub' }])
  })

  it('cuts long text around the match', async () => {
    addThread('T', 1, { items: [assistant('i', `${'a'.repeat(500)} needle ${'b'.repeat(500)}`)] })
    const [match] = (await page('needle')).found[0]?.matches ?? []
    expect(match?.before.startsWith('…')).toBe(true)
    expect(match?.after.endsWith('…')).toBe(true)
    expect(`${match?.before}${match?.after}`.length).toBeLessThan(210)
  })

  it('takes the query as text, not as a pattern', async () => {
    const id = addThread('Fix a.b(c)', 1)
    addThread('Fix axb(c)', 1)
    expect((await page('A.B(')).found.map(({ thread }) => thread.id)).toEqual([id])
  })

  it('goes on after a page without missing or repeating a thread', async () => {
    const ids = Array.from({ length: 7 }, (_, at) =>
      addThread(at % 2 === 0 ? 'needle' : 'T', at % 3, { items: [user('u', 'needle')] })
    )
    const seen: Array<string> = []
    let cursor: string | null = null
    do {
      const { found, next }: Awaited<ReturnType<typeof page>> = await page('needle', cursor, { limit: 2 })
      seen.push(...found.map(({ thread }) => thread.id))
      cursor = next
    } while (cursor !== null)
    expect(seen).toHaveLength(7)
    expect(new Set(seen)).toEqual(new Set(ids))
  })

  it('returns early with a cursor when it takes long', async () => {
    addThread('T', 3)
    addThread('T', 2)
    addThread('needle', 1)
    let clock = 0
    const { found, next } = await page('needle', null, { pageMs: 5, now: () => (clock += 3) })
    expect(found).toHaveLength(1)
    expect(next).not.toBeNull()
  })
})

describe('searchThreads', () => {
  it('covers archived threads, but none that is hidden', async () => {
    const archived = addThread('needle', 1, { archivedAt: 5 })
    addThread('needle', 1, { schedule: { scheduleId: 's', role: 'improve' } })
    const { hits } = resultOf(await search('needle'))
    expect(hits).toMatchObject([{ thread: { id: archived }, archived: true, titleMatch: true }])
  })

  it('gives only the title of a thread on another computer', async () => {
    addThread('needle', 1, { environmentId: 'e', items: [user('u', 'needle')] })
    addThread('T', 1, { environmentId: 'e', items: [user('u', 'needle')] })
    expect(resultOf(await search('needle')).hits).toMatchObject([{ titleMatch: true, matches: [] }])
  })

  it('refuses what it cannot search for', async () => {
    expect(codeOf(await search('  '))).toBe('badRequest')
    expect(codeOf(await search('x'.repeat(201)))).toBe('badRequest')
    expect(codeOf(await search('x', { cursor: '{"a":1}' }))).toBe('staleCursor')
    expect(codeOf(await search('x', { cursor: '[2,0,"a"]' }))).toBe('staleCursor')
    expect(codeOf(await search('x', { environmentId: 'gone' }))).toBe('notFound')
  })

  it('stops for a newer search and when the phone leaves', async () => {
    const long = 'lorem ipsum '.repeat(2_000)
    for (let at = 0; at < 20; at++) {
      addThread('T', at, { items: Array.from({ length: 50 }, (_, index) => user(`${index}`, long)) })
    }
    const first = search('needle')
    const second = search('lorem', { limit: 1 })
    expect(codeOf(await first)).toBe('invalidState')
    expect(codeOf(await second)).toBe('ok')
    const third = search('needle')
    stopThreadSearch('phone')
    expect(codeOf(await third)).toBe('invalidState')
    const [one, other] = [search('lorem', { limit: 1, client: 'a' }), search('lorem', { limit: 1, client: 'b' })]
    expect([codeOf(await one), codeOf(await other)]).toEqual(['ok', 'ok'])
  })
})
