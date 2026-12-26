import type { CommandOf, Outcome, SessionPlace, SessionSource } from '@mood-code/protocol'
import { DEFAULT_SESSIONS, MAX_SESSIONS, MAX_SESSION_SEARCH_CHARS } from '@mood-code/protocol'
import { canResumeHere, matchProject, ownSessionIds, sessionKey } from '@/features/find-sessions/sessions'
import { useFindSessions } from '@/features/find-sessions/store'
import { importSession } from '@/features/find-sessions/utils'
import { useProviders } from '@/features/models/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { CliTranscript, FoundSession } from '@/lib/ipc'
import { SESSIONS_KNOWN_MAX, SESSION_KEPT_MS, SESSION_REFRESH_MS } from './constants'
import { errorText, failure, noProject, ok, projectOf } from './lookup'
import { sessionPage, toSessionView, toSourceCounts } from './session-views'

type SessionCommand = CommandOf<'searchSessions' | 'getSession' | 'importSession'>

const shown = new Map<string, FoundSession>()

const remember = (session: FoundSession) => {
  const key = sessionKey(session)
  shown.delete(key)
  shown.set(key, session)
  for (const oldest of shown.keys()) {
    if (shown.size <= SESSIONS_KNOWN_MAX) break
    shown.delete(oldest)
  }
}

let refreshedAt = 0

// Sessions are read again only while something watches their folders, which the desktop's own dialog does.
const refresh = async () => {
  if (useFindSessions.getState().isOpen || Date.now() - refreshedAt < SESSION_REFRESH_MS) return
  refreshedAt = Date.now()
  await ipc.cliHistoryWatch()
  if (!useFindSessions.getState().isOpen) await ipc.cliHistoryUnwatch()
}

const viewFacts = async () => {
  const { projects, threads } = useWorkspace.getState()
  return { home: await ipc.homeDir().catch(() => ''), projects, threads }
}

const search = async ({ query, source, offset, limit }: CommandOf<'searchSessions'>): Promise<Outcome> => {
  if (query.length > MAX_SESSION_SEARCH_CHARS) {
    return failure('badRequest', `Search for at most ${MAX_SESSION_SEARCH_CHARS} characters.`)
  }
  const from = offset ?? 0
  if (from === 0) await refresh()
  const found = await ipc.cliHistorySearch(query, source ?? null, ownSessionIds(useWorkspace.getState().threads))
  const page = found.sessions.slice(from, from + Math.min(Math.max(limit ?? DEFAULT_SESSIONS, 1), MAX_SESSIONS))
  page.forEach(remember)
  const facts = await viewFacts()
  return ok({
    type: 'searchSessions',
    sessions: page.map((session) => toSessionView(session, facts)),
    counts: toSourceCounts(found),
    total: found.total,
    hasMore: from + page.length < found.sessions.length,
    indexing: found.indexing
  })
}

let kept: { key: string; at: number; transcript: CliTranscript } | null = null

const transcriptOf = async (session: FoundSession) => {
  const key = sessionKey(session)
  if (kept?.key === key && Date.now() - kept.at < SESSION_KEPT_MS) return kept.transcript
  const transcript = await ipc.cliHistoryTranscript(session.source, session.id)
  kept = { key, at: Date.now(), transcript }
  return transcript
}

const read = async (session: FoundSession, before: number | null): Promise<Outcome> => {
  const transcript = await transcriptOf(session)
  return ok({
    type: 'getSession',
    session: toSessionView(session, await viewFacts()),
    ...sessionPage(transcript.entries, before),
    truncated: transcript.truncated,
    canResume: canResumeHere(transcript, useProviders.getState().instances)
  })
}

type Placed = { ok: true; project: Project | null } | { ok: false; refusal: Outcome }

const projectFor = (session: FoundSession, place: SessionPlace): Placed => {
  switch (place.type) {
    case 'folder':
      return { ok: true, project: matchProject(session.cwd, useWorkspace.getState().projects) }
    case 'noProject':
      return { ok: true, project: null }
    case 'project': {
      const project = projectOf(place.projectId)
      return project ? { ok: true, project } : { ok: false, refusal: noProject(place.projectId) }
    }
  }
}

const known = (source: SessionSource, id: string) => shown.get(sessionKey({ source, id }))

export const handleSessionCommand = async (command: SessionCommand): Promise<Outcome> => {
  if (command.type === 'searchSessions') return search(command)
  const session = known(command.source, command.id)
  if (!session) return failure('notFound', 'Search for this session again before opening it.')
  try {
    if (command.type === 'getSession') return await read(session, command.before ?? null)
    const placed = projectFor(session, command.place)
    if (!placed.ok) return placed.refusal
    const { threadId, isNew } = await importSession({ session, project: placed.project }, command.resume)
    return ok({ type: 'importSession', threadId, isNew })
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}
