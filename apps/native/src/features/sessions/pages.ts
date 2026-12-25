import type { ResultFor, SessionView } from '@mood-code/protocol'

type Page = ResultFor<'searchSessions'>

export type SessionList = Pick<Page, 'sessions' | 'counts' | 'total' | 'hasMore' | 'indexing'> & { next: number }

export const sessionKey = ({ source, id }: Pick<SessionView, 'source' | 'id'>) => `${source} ${id}`

const without = (sessions: readonly SessionView[], known: readonly SessionView[]) => {
  const keys = new Set(known.map(sessionKey))
  return sessions.filter((session) => !keys.has(sessionKey(session)))
}

export const firstPage = ({ sessions, counts, total, hasMore, indexing }: Page): SessionList => ({
  sessions,
  counts,
  total,
  hasMore,
  indexing,
  next: sessions.length
})

// New sessions found meanwhile move the rest down, so a page can repeat some that are here already.
export const nextPage = (list: SessionList, page: Page): SessionList => ({
  ...firstPage(page),
  sessions: [...list.sessions, ...without(page.sessions, list.sessions)],
  next: list.next + page.sessions.length
})

// The first page read again while the desktop still finds more; the pages below it stay.
export function refreshed(list: SessionList, page: Page): SessionList {
  const sessions = [...page.sessions, ...without(list.sessions, page.sessions)]
  return { ...firstPage(page), sessions, next: sessions.length, hasMore: sessions.length < page.total }
}
