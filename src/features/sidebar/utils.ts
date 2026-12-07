import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'

import { deleteSession } from '@/features/sessions/utils'
import { useSettings } from '@/features/settings/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Session, SessionBucket } from '@/features/workspace/types'
import {
  formatDateTime,
  lastActivityAt,
  listOrderAt,
  relativeTime,
  runningSubagents,
  sessionBucket,
  subagentsRunningLabel
} from '@/features/workspace/utils'

import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from './constants'

export const sessionsByBucket = (
  sessions: Array<Session>,
  filter: ProjectChoice | null,
  search: string,
  now: number
): Record<SessionBucket, Array<Session>> => {
  const query = search.trim().toLowerCase()
  const matches = (session: Session) =>
    session.schedule?.role !== 'chat' &&
    (filter === null || (filter === NO_PROJECT ? session.projectId === null : session.projectId === filter)) &&
    (!query || session.title.toLowerCase().includes(query))
  const visible = sessions.filter(matches).sort((a, b) => listOrderAt(b) - listOrderAt(a))
  const byBucket: Record<SessionBucket, Array<Session>> = { active: [], snoozed: [], settled: [], archived: [] }
  for (const session of visible) byBucket[sessionBucket(session, now)].push(session)
  const pinned = byBucket.active.filter((session) => session.pinnedAt !== null)
  pinned.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  byBucket.active = [...pinned, ...byBucket.active.filter((session) => session.pinnedAt === null)]
  return byBucket
}

export const projectItemValue = (project: Project) => `${project.name} ${project.path} ${project.id}`

export const filterItemValue = (filter: ProjectChoice | null, project: Project | null) => {
  if (filter === null) return ALL_PROJECTS_VALUE
  if (filter === NO_PROJECT) return NO_PROJECT_VALUE
  return project ? projectItemValue(project) : ALL_PROJECTS_VALUE
}

const turnLabel = (session: Session) => {
  if (session.turnStartedAt !== null) return 'running'
  switch (session.lastTurnStatus) {
    case null:
    case 'done':
      return null
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
  }
}

export const sessionRowLabel = (session: Session, projectName: string, now: number) => {
  const age = relativeTime(lastActivityAt(session), now)
  const activity = session.turnStartedAt !== null ? null : age === 'now' ? 'just now' : `${age} ago`
  const subagents = runningSubagents(session)
  return [
    session.title,
    projectName,
    session.pinnedAt !== null && sessionBucket(session, now) === 'active' ? 'pinned' : null,
    session.unread ? 'unread' : null,
    turnLabel(session),
    subagents > 0 ? subagentsRunningLabel(subagents) : null,
    activity
  ]
    .filter((part) => part !== null)
    .join(', ')
}

// Formatting a date for every row on every render is wasted work; the tooltip is filled in on hover instead.
export const showDateTitle = (timestamp: number) => (event: React.PointerEvent<HTMLElement>) => {
  event.currentTarget.title = formatDateTime(timestamp)
}

export const startDraft = (choice: ProjectChoice, navigate: ReturnType<typeof useNavigate>) => {
  const workspace = useWorkspace.getState()
  workspace.setDraftProject(choice)
  workspace.setDraftOpen(true)
  if (choice !== NO_PROJECT) workspace.setActiveProjectKey(choice)
  workspace.setPaletteOpen(false)
  void navigate({ to: '/' })
}

export const useStartDraft = () => {
  const navigate = useNavigate()
  return useCallback((choice: ProjectChoice) => startDraft(choice, navigate), [navigate])
}

export const copyToClipboard = (text: string, label: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    (error: unknown) => toast.error(`Could not copy: ${String(error)}`)
  )

export const requestDeleteSession = (sessionId: string, openConfirm: () => void) => {
  if (useSettings.getState().confirmDeleteSession) openConfirm()
  else deleteSession(sessionId)
}
