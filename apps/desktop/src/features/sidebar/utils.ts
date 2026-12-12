import { t } from '@lingui/core/macro'
import { useCallback } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { useSettings } from '@/features/settings/store'
import { deleteThread } from '@/features/threads/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Thread, ThreadBucket } from '@/features/workspace/types'
import {
  helpersRunningLabel,
  lastActivityAt,
  listOrderAt,
  runningSubagents,
  threadBucket
} from '@/features/workspace/utils'
import { formatDateTime, timeAgo } from '@/lib/dates'
import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from './constants'

export const threadsByBucket = (
  threads: Array<Thread>,
  filter: ProjectChoice | null,
  search: string,
  now: number
): Record<ThreadBucket, Array<Thread>> => {
  const query = search.trim().toLowerCase()
  const matches = (thread: Thread) =>
    thread.schedule === undefined &&
    (filter === null || (filter === NO_PROJECT ? thread.projectId === null : thread.projectId === filter)) &&
    (!query || thread.title.toLowerCase().includes(query))
  const visible = threads.filter(matches).sort((a, b) => listOrderAt(b) - listOrderAt(a))
  const byBucket: Record<ThreadBucket, Array<Thread>> = { active: [], snoozed: [], settled: [], archived: [] }
  for (const thread of visible) byBucket[threadBucket(thread, now)].push(thread)
  const pinned = byBucket.active.filter((thread) => thread.pinnedAt !== null)
  pinned.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  byBucket.active = [...pinned, ...byBucket.active.filter((thread) => thread.pinnedAt === null)]
  return byBucket
}

export const projectItemValue = (project: Project) => `${project.name} ${project.path} ${project.id}`

export const filterItemValue = (filter: ProjectChoice | null, project: Project | null) => {
  if (filter === null) return ALL_PROJECTS_VALUE
  if (filter === NO_PROJECT) return NO_PROJECT_VALUE
  return project ? projectItemValue(project) : ALL_PROJECTS_VALUE
}

const turnLabel = (thread: Thread) => {
  if (thread.turnStartedAt !== null) return t`running`
  switch (thread.lastTurnStatus) {
    case null:
    case 'done':
      return null
    case 'failed':
      return t`failed`
    case 'stopped':
      return t`stopped`
  }
}

export const threadRowLabel = (thread: Thread, projectName: string, now: number, subThreads = 0) => {
  const activity = thread.turnStartedAt !== null ? null : timeAgo(lastActivityAt(thread), now)
  const subagents = runningSubagents(thread)
  return [
    thread.title,
    projectName,
    thread.pinnedAt !== null && threadBucket(thread, now) === 'active' ? t`pinned` : null,
    thread.unread ? t`unread` : null,
    turnLabel(thread),
    subagents + subThreads > 0 ? helpersRunningLabel(subagents, subThreads) : null,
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
    () => toast.success(t`${label} copied`),
    (error: unknown) => toast.error(t`Could not copy: ${String(error)}`)
  )

export const requestDeleteThread = (threadId: string, openConfirm: () => void) => {
  if (useSettings.getState().confirmDeleteThread) openConfirm()
  else deleteThread(threadId)
}

export const threadRingState = (thread: Thread, needsYou: boolean): RingState => {
  if (needsYou) return 'needsYou'
  if (thread.turnStartedAt !== null) return 'working'
  if (thread.lastTurnStatus === 'failed') return 'failed'
  if (thread.unread) return 'doneUnread'
  if (thread.parent) return 'subThread'
  return thread.lastTurnStatus === 'done' ? 'read' : 'idle'
}
