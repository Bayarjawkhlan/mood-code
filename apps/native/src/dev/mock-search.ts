import type {
  ChatItemView,
  Command,
  CommandResult,
  FileSearchHit,
  ProtocolError,
  SessionSource,
  SessionView,
  ThreadHit,
  ThreadSummary
} from '@mood-code/protocol'

import { mockPaths, mockRead } from '@/dev/mock-files'

const HOUR = 3_600_000

type SearchCommand = Extract<
  Command,
  {
    type: 'searchThreads' | 'searchInFiles' | 'cancelSearchInFiles' | 'searchSessions' | 'getSession' | 'importSession'
  }
>

type Answer = { result: CommandResult } | { error: ProtocolError }

type World = {
  threads: Map<string, ThreadSummary>
  archived: Map<string, ThreadSummary>
  transcripts: Map<string, ChatItemView[]>
  subThreads: Map<string, { id: string }[]>
  addThread: (thread: Partial<ThreadSummary> & Pick<ThreadSummary, 'title' | 'agent'>, items: ChatItemView[]) => string
}

const refuse = (code: ProtocolError['code'], message: string): Answer => ({
  error: { code, message, retryable: false }
})

const AROUND = 70
const PER_PAGE = 4

function snippet(text: string, needle: string) {
  const at = text.toLowerCase().indexOf(needle)
  if (at < 0) return null
  const from = Math.max(0, at - AROUND)
  const end = Math.min(text.length, at + needle.length + AROUND)
  const line = (part: string) => part.replace(/\s+/g, ' ')
  return {
    before: `${from > 0 ? '…' : ''}${line(text.slice(from, at))}`,
    text: text.slice(at, at + needle.length),
    after: `${line(text.slice(at + needle.length, end))}${end < text.length ? '…' : ''}`
  }
}

function matchesIn(items: readonly ChatItemView[], needle: string, subThreadId?: string): ThreadHit['matches'] {
  return items.flatMap((item): ThreadHit['matches'] => {
    if (item.kind !== 'user' && item.kind !== 'assistant') return []
    const found = snippet(item.text, needle)
    return found
      ? [{ itemId: item.id, by: item.kind, ...found, ...(subThreadId !== undefined && { subThreadId }) }]
      : []
  })
}

const FILES = 124
const TOTAL = 2000

function manyMatches(pattern: string): FileSearchHit[] {
  const each = Math.floor(TOTAL / FILES)
  return Array.from({ length: FILES }, (_, file) => {
    const count = file === 0 ? TOTAL - each * (FILES - 1) : each
    return {
      path: `packages/generated/src/tables/table-${String(file).padStart(3, '0')}.ts`,
      count,
      matches: Array.from({ length: count }, (__, index) => ({
        line: 3 + index * 4,
        column: 6,
        length: pattern.length,
        before: 'const ',
        text: pattern,
        after: ` = columns.map((column) => format(column, ${index}))`
      }))
    }
  })
}

const SOURCES: { source: SessionSource; label: string }[] = [
  { source: 'claude', label: 'Claude Code' },
  { source: 'codex', label: 'Codex' }
]

const TITLES = [
  'Fix the flaky login test',
  'Why does the build use two copies of react',
  'Write a migration for the ledger table',
  'Explain how the relay picks a computer',
  'Rename the settings page and keep the old link working for people who saved it',
  'Speed up the cold start',
  'Set up a preview deployment'
]

const FOLDERS = [
  '~/Documents/projects/mood-code',
  '~/Documents/projects/ledger-api',
  '~/Documents/projects/playground',
  '~/work/talks',
  null
]
const FOLDER_PROJECTS = ['p-mood', 'p-ledger', null, null, null]

function sessionAt(index: number, now: number): SessionView {
  const isCodex = index % 4 === 3
  const title = TITLES[index % TITLES.length] ?? ''
  const place = index % FOLDERS.length
  return {
    source: isCodex ? 'codex' : 'claude',
    id: `session-${index}`,
    agent: isCodex ? 'codex' : 'claude',
    title: index % 11 === 6 ? '' : title,
    firstPrompt: `${title}. Look at the code first and tell me what you find.`,
    folder: FOLDERS[place] ?? null,
    folderExists: place !== 3,
    branch: place < 2 ? 'main' : null,
    model: isCodex ? 'gpt-5.6-codex' : 'claude-opus-5-5',
    turns: 2 + (index % 9),
    startedAt: now - (index + 2) * 5 * HOUR,
    updatedAt: now - (index + 1) * 5 * HOUR,
    canImport: index % 13 !== 12,
    snippet: [],
    projectId: FOLDER_PROJECTS[place] ?? null,
    threadId: index === 2 ? 't-settled-8' : null
  }
}

const sessionItems = (session: SessionView): ChatItemView[] =>
  Array.from({ length: 60 }, (_, index): ChatItemView[] => [
    {
      kind: 'user',
      id: `${session.id}-u${index}`,
      text: index === 0 ? session.firstPrompt : `Step ${index + 1}: go on with the next part and keep the tests green.`,
      imageCount: 0
    },
    {
      kind: 'assistant',
      id: `${session.id}-a${index}`,
      text: `I read the files for step ${index + 1}. The cause is in \`src/session/${index}.ts\`: the value is read before it is set. I moved the read and the test passes.`
    }
  ]).flat()

export function createMockSearch(world: World) {
  let reads = 0
  const now = Date.now()
  const all = Array.from({ length: 300 }, (_, index) => sessionAt(index, now))
  const imported = new Map<string, string>()

  const searchThreads = ({
    query,
    cursor,
    environmentId
  }: Extract<SearchCommand, { type: 'searchThreads' }>): Answer => {
    const needle = query.trim().toLowerCase()
    const places = [
      { environmentId: 'env-linux', name: 'Linux box' },
      { environmentId: 'env-laptop', name: 'Old laptop' }
    ]
    if (environmentId === 'env-laptop') return refuse('invalidState', 'Old laptop is offline.')
    if (environmentId !== undefined)
      return { result: { type: 'searchThreads', hits: [], nextCursor: null, environments: [] } }
    // The first pages are empty on purpose: the desktop answers after a while even when it found nothing yet.
    const page = Number(cursor ?? 0)
    if (page < 2)
      return { result: { type: 'searchThreads', hits: [], nextCursor: String(page + 1), environments: places } }
    const hits = [...world.threads.values(), ...world.archived.values()]
      .filter((thread) => thread.bot?.role !== 'look')
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
      .flatMap((thread): ThreadHit[] => {
        const inSubs = (world.subThreads.get(thread.id) ?? []).flatMap((sub) =>
          matchesIn(world.transcripts.get(sub.id) ?? [], needle, sub.id)
        )
        const matches = [...matchesIn(world.transcripts.get(thread.id) ?? [], needle), ...inSubs].reverse()
        const titleMatch = thread.title.toLowerCase().includes(needle)
        if (matches.length === 0 && !titleMatch) return []
        return [
          {
            thread,
            archived: world.archived.has(thread.id),
            titleMatch,
            matches: matches.slice(0, 5),
            more: matches.length > 5
          }
        ]
      })
    const start = (page - 2) * PER_PAGE
    return {
      result: {
        type: 'searchThreads',
        hits: hits.slice(start, start + PER_PAGE),
        nextCursor: start + PER_PAGE < hits.length ? String(page + 1) : null,
        environments: places
      }
    }
  }

  const searchFiles = ({ query }: Extract<SearchCommand, { type: 'searchInFiles' }>): Answer => {
    const { pattern, matchCase, wholeWord, isRegex } = query
    const done = (
      files: FileSearchHit[],
      patch: { limited?: boolean; stopped?: boolean; leftOut?: number; problem?: string } = {}
    ) => ({
      result: {
        type: 'searchInFiles' as const,
        files,
        matches: files.reduce((sum, { count }) => sum + count, 0),
        limited: patch.limited ?? false,
        stopped: patch.stopped ?? false,
        leftOut: patch.leftOut ?? 0,
        problem: patch.problem ?? null
      }
    })
    if (pattern === 'row') return done(manyMatches(pattern), { limited: true, leftOut: 3 })
    if (pattern === 'slow') return done([], { stopped: true })
    let search: RegExp
    try {
      const source = isRegex ? pattern : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      search = new RegExp(wholeWord ? `\\b(?:${source})\\b` : source, matchCase ? 'g' : 'gi')
    } catch {
      return done([], { problem: 'This is not a valid regular expression: a bracket is not closed.' })
    }
    const files = mockPaths().flatMap(({ path, kind }): FileSearchHit[] => {
      const text = kind === 'file' ? mockRead(path, 200_000)?.text : null
      if (!text || text.length > 60_000) return []
      const matches = text.split('\n').flatMap((content, index) =>
        [...content.matchAll(search)]
          .filter((match) => match[0] !== '')
          .map((match) => ({
            line: index + 1,
            column: match.index,
            length: match[0].length,
            before: content.slice(Math.max(0, match.index - 40), match.index),
            text: match[0],
            after: content.slice(match.index + match[0].length, match.index + match[0].length + 80)
          }))
      )
      return matches.length > 0 ? [{ path, count: matches.length, matches: matches.slice(0, 40) }] : []
    })
    return done(files, { leftOut: 2 })
  }

  const withThread = (session: SessionView) => ({ ...session, threadId: imported.get(session.id) ?? session.threadId })

  const searchSessions = ({
    query,
    source,
    offset = 0,
    limit = 50
  }: Extract<SearchCommand, { type: 'searchSessions' }>): Answer => {
    if (offset === 0) reads += 1
    const known = all.slice(0, Math.min(300, reads * 60))
    const needle = query.trim().toLowerCase()
    const found = known.filter((session) => {
      const text = `${session.title} ${session.firstPrompt} ${session.folder ?? ''}`.toLowerCase()
      return needle === '' || text.includes(needle)
    })
    const shown = found.filter((session) => source === undefined || session.source === source)
    return {
      result: {
        type: 'searchSessions',
        sessions: shown.slice(offset, offset + limit).map((session) => {
          const match = needle === '' ? null : snippet(session.firstPrompt, needle)
          return {
            ...withThread(session),
            snippet: match ? [{ text: match.before }, { text: match.text, isMatch: true }, { text: match.after }] : []
          }
        }),
        counts: SOURCES.map((one) => ({
          ...one,
          count: found.filter((session) => session.source === one.source).length
        })),
        total: shown.length,
        hasMore: offset + limit < shown.length,
        indexing: known.length < 300
      }
    }
  }

  const answer = (command: SearchCommand): Answer => {
    switch (command.type) {
      case 'searchThreads':
        return searchThreads(command)
      case 'searchInFiles':
        return searchFiles(command)
      case 'cancelSearchInFiles':
        return { result: { type: 'cancelSearchInFiles' } }
      case 'searchSessions':
        return searchSessions(command)
      case 'getSession': {
        const session = all.find(({ id }) => id === command.id)
        if (!session) return refuse('notFound', 'Search for this session again before opening it.')
        const items = sessionItems(session)
        const end = command.before ?? items.length
        const start = Math.max(0, end - 30)
        return {
          result: {
            type: 'getSession',
            session: withThread(session),
            items: items.slice(start, end),
            nextBefore: start > 0 ? start : null,
            truncated: session.id === 'session-1',
            canResume: session.source === 'claude'
          }
        }
      }
      case 'importSession': {
        const session = all.find(({ id }) => id === command.id)
        if (!session) return refuse('notFound', 'Search for this session again before opening it.')
        const known = imported.get(session.id) ?? session.threadId
        if (known !== null) return { result: { type: 'importSession', threadId: known, isNew: false } }
        const projectId =
          command.place.type === 'project'
            ? command.place.projectId
            : command.place.type === 'folder'
              ? session.projectId
              : null
        const label = session.source === 'codex' ? 'Codex' : 'Claude Code'
        const note = command.resume
          ? `Imported from ${label}. The next prompt continues the same ${label} session.`
          : `Imported from ${label}. The next prompt starts a new session with this history as context.`
        const threadId = world.addThread(
          { title: session.title || session.firstPrompt, agent: session.agent, projectId },
          [...sessionItems(session), { kind: 'notice', id: `${session.id}-note`, tone: 'info', text: note }]
        )
        imported.set(session.id, threadId)
        return { result: { type: 'importSession', threadId, isNew: true } }
      }
    }
  }
  return { answer }
}
