import type { ChatItemView, SessionSourceCount, SessionView } from '@mood-code/protocol'
import { CLI_SOURCE_INFO } from '@/features/find-sessions/constants'
import {
  homeShort,
  importedThreadOf,
  matchProject,
  snippetParts,
  sourceLabel,
  transcriptItems
} from '@/features/find-sessions/sessions'
import { workFolds } from '@/features/threads/tool-runs'
import type { Project, Thread } from '@/features/workspace/types'
import type { CliHistorySearch, FoundSession, TranscriptEntry } from '@/lib/ipc'
import { sliceWhole } from '@/lib/utils'
import { byteLength } from './clip'
import { SESSION_TEXT_MAX_CHARS, TRANSCRIPT_PAGE_MAX_BYTES } from './constants'
import { toChatItemView } from './transcript-views'

const clip = (text: string) =>
  text.length > SESSION_TEXT_MAX_CHARS ? `${sliceWhole(text, SESSION_TEXT_MAX_CHARS - 1)}…` : text

type Facts = { home: string; projects: ReadonlyArray<Project>; threads: ReadonlyArray<Thread> }

export const toSessionView = (session: FoundSession, { home, projects, threads }: Facts): SessionView => ({
  source: session.source,
  id: session.id,
  agent: sourceLabel(session.source),
  title: clip(session.title),
  firstPrompt: clip(session.firstPrompt),
  folder: session.cwd === null ? null : homeShort(session.cwd, home),
  folderExists: session.cwdExists,
  branch: session.branch,
  model: session.model,
  turns: session.turns,
  startedAt: session.startedAt,
  updatedAt: session.updatedAt,
  canImport: CLI_SOURCE_INFO[session.source].agent !== null,
  snippet:
    session.snippet === null
      ? []
      : snippetParts(session.snippet).map(({ text, isMatch }) => ({ text, ...(isMatch && { isMatch: true }) })),
  projectId: matchProject(session.cwd, projects)?.id ?? null,
  threadId: importedThreadOf(threads, session)?.id ?? null
})

export const toSourceCounts = ({ counts }: Pick<CliHistorySearch, 'counts'>): Array<SessionSourceCount> =>
  counts.map(({ source, count }) => ({ source, label: sourceLabel(source), count }))

const PAGE_ENTRIES = 100

// The newest entries first page by page, each page oldest first; an entry's place is its id, so pages fit together.
export const sessionPage = (entries: ReadonlyArray<TranscriptEntry>, before: number | null) => {
  const end = Math.min(Math.max(before ?? entries.length, 0), entries.length)
  const first = Math.max(0, end - PAGE_ENTRIES)
  const items = transcriptItems(entries.slice(first, end)).map((item, index) => ({
    ...item,
    id: `entry-${first + index}`
  }))
  const folds = workFolds(items)
  const page: Array<ChatItemView> = []
  let bytes = 0
  let start = end
  for (const item of items.toReversed()) {
    const view = toChatItemView(item, [], folds)
    const size = byteLength(JSON.stringify(view))
    if (page.length > 0 && bytes + size > TRANSCRIPT_PAGE_MAX_BYTES) break
    bytes += size
    page.unshift(view)
    start--
  }
  return { items: page, nextBefore: start > 0 ? start : null }
}
