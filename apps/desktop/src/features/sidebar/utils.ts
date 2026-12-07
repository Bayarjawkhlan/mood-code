import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'

import { deleteThread } from '@/features/threads/utils'
import { useSettings } from '@/features/settings/store'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectChoice, Thread, ThreadBucket } from '@/features/workspace/types'
import {
  formatDateTime,
  lastActivityAt,
  listOrderAt,
  relativeTime,
  runningSubagents,
  threadBucket,
  subagentsRunningLabel
} from '@/features/workspace/utils'

import { ALL_PROJECTS_VALUE, NO_PROJECT_VALUE } from './constants'

export const threadsByBucket = (
  threads: Array<Thread>,
  filter: ProjectChoice | null,
  search: string,
  now: number
): Record<ThreadBucket, Array<Thread>> => {
  const query = search.trim().toLowerCase()
  const matches = (thread: Thread) =>
    thread.schedule?.role !== 'chat' &&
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
  if (thread.turnStartedAt !== null) return 'running'
  switch (thread.lastTurnStatus) {
    case null:
    case 'done':
      return null
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
  }
}

export const threadRowLabel = (thread: Thread, projectName: string, now: number) => {
  const age = relativeTime(lastActivityAt(thread), now)
  const activity = thread.turnStartedAt !== null ? null : age === 'now' ? 'just now' : `${age} ago`
  const subagents = runningSubagents(thread)
  return [
    thread.title,
    projectName,
    thread.pinnedAt !== null && threadBucket(thread, now) === 'active' ? 'pinned' : null,
    thread.unread ? 'unread' : null,
    turnLabel(thread),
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

export const requestDeleteThread = (threadId: string, openConfirm: () => void) => {
  if (useSettings.getState().confirmDeleteThread) openConfirm()
  else deleteThread(threadId)
}
