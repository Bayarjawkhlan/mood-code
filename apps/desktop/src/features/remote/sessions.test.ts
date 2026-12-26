import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandOf, CommandType, Outcome, ResultFor } from '@mood-code/protocol'
import '@/lib/test-page'
import { useProviders } from '@/features/models/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { CliTranscript, FoundSession, TranscriptEntry } from '@/lib/ipc'
import { MESSAGE_TEXT_MAX_BYTES } from './constants'
import { sessionPage } from './session-views'
import { handleSessionCommand } from './sessions'

const app = vi.hoisted(() => ({
  sessions: [] as Array<unknown>,
  asked: [] as Array<string>,
  transcript: null as unknown
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const known: Record<string, (...args: Array<never>) => unknown> = {
    homeDir: () => '/Users/me',
    cliHistorySearch: () => ({
      sessions: app.sessions,
      counts: [{ source: 'claude', count: 3 }],
      total: 3,
      indexing: false
    }),
    cliHistoryTranscript: (source: string, id: string) => {
      app.asked.push(`${source} ${id}`)
      return app.transcript
    }
  }
  const ipc = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: Array<never>) =>
          (await known[name]?.(...args)) ?? null
    }
  )
  return { ...actual, ipc }
})

const session = (id: string, patch: Partial<FoundSession> = {}): FoundSession => ({
  source: 'claude',
  id,
  title: 'Fix the login',
  firstPrompt: 'It fails',
  cwd: '/Users/me/app/web',
  cwdExists: true,
  branch: 'main',
  model: null,
  turns: 1,
  startedAt: null,
  updatedAt: 5,
  configDir: null,
  canResume: true,
  snippet: null,
  ...patch
})

const transcript = (entries: Array<TranscriptEntry>): CliTranscript => ({
  source: 'claude',
  id: 'a',
  title: null,
  cwd: '/Users/me/app/web',
  cwdExists: true,
  branch: null,
  model: null,
  startedAt: null,
  updatedAt: null,
  turns: 1,
  configDir: null,
  canResume: true,
  entries,
  truncated: false
})

const okOf = <T extends CommandType>(outcome: Outcome, type: T): ResultFor<T> => {
  if (outcome.status !== 'ok' || outcome.result.type !== type) throw new Error(JSON.stringify(outcome))
  return outcome.result as ResultFor<T>
}

const codeOf = (outcome: Outcome) => (outcome.status === 'error' ? outcome.error.code : 'ok')

const search = async (patch: { query?: string; offset?: number; limit?: number } = {}) =>
  okOf(await handleSessionCommand({ type: 'searchSessions', query: '', ...patch }), 'searchSessions')

beforeEach(() => {
  app.asked = []
  app.sessions = [session('a'), session('b', { cwd: null, snippet: 'the \u0002login\u0003 page' }), session('c')]
  app.transcript = transcript([
    { type: 'prompt', text: 'It fails', at: 1 },
    { type: 'reply', text: 'Fixed.' }
  ])
  useProviders.setState({ instances: [] })
  const project: Project = {
    id: 'p1' as ProjectId,
    name: 'App',
    path: '/Users/me/app',
    image: null,
    imageCheckedAt: null,
    pinned: false,
    lastUsedAt: null
  }
  useWorkspace.setState({ projects: [project], threads: [] })
})

describe('sessions made outside Mood Code', () => {
  it('come in pages, with their project and where the words were found', async () => {
    const first = await search({ limit: 2 })
    expect(first).toMatchObject({
      total: 3,
      hasMore: true,
      counts: [{ source: 'claude', label: 'Claude Code', count: 3 }]
    })
    expect(first.sessions[0]).toMatchObject({ folder: '~/app/web', projectId: 'p1', threadId: null, canImport: true })
    expect(first.sessions[1]).toMatchObject({
      folder: null,
      projectId: null,
      snippet: [{ text: 'the ' }, { text: 'login', isMatch: true }, { text: ' page' }]
    })
    expect(await search({ offset: 2 })).toMatchObject({ sessions: [{ id: 'c' }], hasMore: false })
    expect(codeOf(await handleSessionCommand({ type: 'searchSessions', query: 'x'.repeat(201) }))).toBe('badRequest')
  })

  it('are read only by an id the search gave', async () => {
    for (const id of ['/etc/passwd', 'never-shown']) {
      expect(codeOf(await handleSessionCommand({ type: 'getSession', source: 'claude', id }))).toBe('notFound')
      const place = { type: 'folder' } as const
      expect(
        codeOf(await handleSessionCommand({ type: 'importSession', source: 'claude', id, place, resume: false }))
      ).toBe('notFound')
    }
    expect(app.asked).toEqual([])
  })

  it('are imported once, into the project that was picked', async () => {
    await search()
    const importInto = (place: CommandOf<'importSession'>['place']) =>
      handleSessionCommand({ type: 'importSession', source: 'claude', id: 'a', place, resume: false })
    expect(codeOf(await importInto({ type: 'project', projectId: 'gone' }))).toBe('notFound')
    const first = okOf(await importInto({ type: 'noProject' }), 'importSession')
    const thread = useWorkspace.getState().threads.find(({ id }) => id === first.threadId)
    expect(first.isNew).toBe(true)
    expect(thread).toMatchObject({ projectId: null, imported: { sessionId: 'a' } })
    const again = okOf(await importInto({ type: 'folder' }), 'importSession')
    expect(again).toMatchObject({ threadId: first.threadId, isNew: false })
    expect((await search()).sessions[0]?.threadId).toBe(first.threadId)
  })
})

describe('sessionPage', () => {
  const entries = Array.from({ length: 250 }, (_, at): TranscriptEntry => ({ type: 'reply', text: `r${at}` }))

  it('goes from the newest entry back to the first', () => {
    const ids: Array<string> = []
    let before: number | null = null
    do {
      const page: ReturnType<typeof sessionPage> = sessionPage(entries, before)
      ids.unshift(...page.items.map(({ id }) => id))
      before = page.nextBefore
    } while (before !== null)
    expect(ids).toEqual(entries.map((_, at) => `entry-${at}`))
  })

  it('caps text as a transcript does', () => {
    const { items } = sessionPage([{ type: 'reply', text: 'x'.repeat(MESSAGE_TEXT_MAX_BYTES * 2) }], null)
    expect(items[0]).toMatchObject({ kind: 'assistant', textTruncated: true })
  })

  it('takes any number a phone sends', () => {
    expect(sessionPage(entries, 9_999).items).toHaveLength(100)
    expect(sessionPage(entries, 0)).toEqual({ items: [], nextBefore: null })
  })
})
