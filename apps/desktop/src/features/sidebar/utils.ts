import { t } from '@lingui/core/macro'
import { useCallback } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { useFindSessions } from '@/features/find-sessions/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { openPage } from '@/features/shell/utils'
import { deleteThread } from '@/features/threads/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, Project, ProjectChoice, Thread, ThreadBucket } from '@/features/workspace/types'
import {
  helpersRunningLabel,
  lastActivityAt,
  listOrderAt,
  runningSubagents,
  threadBucket
} from '@/features/workspace/utils'
import { formatDateTime, timeAgo } from '@/lib/dates'
import { ALL_PROJECTS_VALUE, NAV_ITEMS, NO_PROJECT_VALUE } from './constants'
import type { NavItemId, SidebarItemPref } from './types'

const threadsByBucket = (
  threads: Array<Thread>,
  filter: ProjectChoice | null,
  search: string,
  now: number
): Record<ThreadBucket, Array<Thread>> => {
  const query = search.trim().toLowerCase()
  const matches = (thread: Thread) =>
    thread.schedule === undefined &&
    thread.bot === undefined &&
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

export type RailGroup = {
  key: string
  project: Project | null
  active: Array<Thread>
  snoozed: Array<Thread>
  settled: Array<Thread>
}

// Pinned projects first, then in the order they were added, so the rail does not reshuffle as projects are used.
export const railGroups = (
  threads: Array<Thread>,
  projects: Array<Project>,
  filter: ProjectChoice | null,
  search: string,
  now: number
): Array<RailGroup> => {
  const byBucket = threadsByBucket(threads, filter, search, now)
  const inProject = (projectId: string | null, bucket: Exclude<ThreadBucket, 'archived'>) =>
    byBucket[bucket].filter((thread) => thread.projectId === projectId)
  const groupOf = (project: Project | null): RailGroup => ({
    key: project?.id ?? NO_PROJECT,
    project,
    active: inProject(project?.id ?? null, 'active'),
    snoozed: inProject(project?.id ?? null, 'snoozed'),
    settled: inProject(project?.id ?? null, 'settled')
  })
  const listed = projects.filter((project) => project.archived !== true && (filter === null || filter === project.id))
  const ordered = [
    ...listed.filter((project) => project.environmentId === undefined && project.pinned),
    ...listed.filter((project) => project.environmentId === undefined && !project.pinned),
    ...listed.filter((project) => project.environmentId !== undefined)
  ]
  const groups = ordered.map(groupOf)
  if (filter === null || filter === NO_PROJECT) groups.push(groupOf(null))
  const hasRows = (group: RailGroup) => group.active.length + group.snoozed.length + group.settled.length > 0
  return groups.filter((group) => (group.project !== null && !search.trim() ? true : hasRows(group)))
}

export const parkedKey = (groupKey: string, bucket: ParkedBucket) => `${groupKey}/${bucket}`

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

export const navItemOf = (id: NavItemId) => NAV_ITEMS.find((item) => item.id === id) ?? NAV_ITEMS[0]

export const openNavItem = (id: NavItemId, navigate: ReturnType<typeof useNavigate>) => {
  if (id === 'findSessions') {
    useFindSessions.getState().setOpen(true)
    return
  }
  const { page } = navItemOf(id)
  if (page !== null) openPage(page, navigate)
}

export const updateSidebarItems = (change: (items: ReadonlyArray<SidebarItemPref>) => Array<SidebarItemPref>) => {
  const settings = useSettings.getState()
  settings.update({ sidebarItems: change(settings.sidebarItems) })
}

// The rail renders its search field only while expanded, so the field exists one frame after expanding.
export const focusRailSearch = () => {
  const layout = useLayout.getState()
  if (!layout.sidebarOpen) layout.toggleSidebar()
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-rail-search]')?.select())
}
