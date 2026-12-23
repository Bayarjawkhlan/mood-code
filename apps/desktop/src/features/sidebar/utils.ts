import { t } from '@lingui/core/macro'
import type { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import type { RingState } from '@/components/status-ring'
import { useFindSessions } from '@/features/find-sessions/store'
import { askAboutSubThreads } from '@/features/orchestration/utils'
import { didNotComplete } from '@/features/orchestration/views'
import { useSettings } from '@/features/settings/store'
import type { RowSpacing } from '@/features/settings/types'
import { useLayout } from '@/features/shell/store'
import { leaveFullPage, openPage } from '@/features/shell/utils'
import { newTerminal } from '@/features/terminal/utils'
import { deleteThread } from '@/features/threads/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, Project, ProjectChoice, Thread } from '@/features/workspace/types'
import {
  helpersRunningLabel,
  lastActivityAt,
  runningSubagents,
  setThreadArchived,
  threadBucket
} from '@/features/workspace/utils'
import { formatDateTime, timeAgo } from '@/lib/dates'
import { ALL_PROJECTS_VALUE, NAV_ITEMS, NO_PROJECT_VALUE } from './constants'
import type { RowForms, RowPlan } from './row-layout'
import { useRail } from './store'
import type { NavItemId, SidebarItemPref } from './types'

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

type RowLabelExtras = { subThreads?: number; needsApproval?: boolean; needsInput?: boolean }

const parkedLabel = (thread: Thread, now: number) => {
  const bucket = threadBucket(thread, now)
  if (bucket === 'snoozed') return t`snoozed`
  return bucket === 'settled' ? t`settled` : null
}

export const threadRowLabel = (
  thread: Thread,
  projectName: string,
  now: number,
  { subThreads = 0, needsApproval = false, needsInput = false }: RowLabelExtras = {}
) => {
  const activity = thread.turnStartedAt !== null ? null : timeAgo(lastActivityAt(thread), now)
  const subagents = runningSubagents(thread)
  return [
    thread.title,
    projectName,
    thread.pinnedAt !== null && threadBucket(thread, now) === 'active' ? t`pinned` : null,
    parkedLabel(thread, now),
    needsApproval ? t`needs your approval` : null,
    needsInput ? t`waits for your answer` : null,
    thread.unread ? t`unread` : null,
    turnLabel(thread),
    subagents + subThreads > 0 ? helpersRunningLabel(subagents, subThreads) : null,
    activity
  ]
    .filter((part) => part !== null)
    .join(', ')
}

// In rem, so rows follow the interface font size. A title on two lines grows past the least height.
const ROW_HEIGHTS = [2.25, 3, 4] as const
const SPACING_HEIGHTS = { compact: -0.375, normal: 0, roomy: 0.5 } as const

export const rowHeight = (plan: RowPlan, forms: RowForms, spacing: RowSpacing) => {
  const base = ROW_HEIGHTS[Math.min(plan.lines.length, ROW_HEIGHTS.length) - 1] ?? ROW_HEIGHTS[0]
  const height = `${base + SPACING_HEIGHTS[spacing]}rem`
  return forms.title === 'two' ? { minHeight: height } : { height }
}

// Formatting a date for every row on every render is wasted work; the tooltip is filled in on hover instead.
export const showDateTitle = (timestamp: number) => (event: React.PointerEvent<HTMLElement>) => {
  event.currentTarget.title = formatDateTime(timestamp)
}

export const copyToClipboard = (text: string, label: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast.success(t`${label} copied`),
    (error: unknown) => toast.error(t`Could not copy: ${String(error)}`)
  )

export const requestDeleteThread = (threadId: string, openConfirm: () => void) => {
  if (askAboutSubThreads(threadId, 'delete')) return
  if (useSettings.getState().confirmDeleteThread) openConfirm()
  else deleteThread(threadId)
}

export const requestArchiveThread = (threadId: string) => {
  if (!askAboutSubThreads(threadId, 'archive')) setThreadArchived(threadId, true)
}

export const threadRingState = (thread: Thread, needsYou: boolean): RingState => {
  if (needsYou) return 'needsYou'
  if (thread.turnStartedAt !== null) return 'working'
  if (thread.lastTurnStatus === 'failed' || didNotComplete(thread)) return 'failed'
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

export const setProjectHidden = (project: Project, hidden: boolean) => {
  const hiddenAt = hidden ? Date.now() : undefined
  const workspace = useWorkspace.getState()
  workspace.updateProject(project.id, { hiddenAt })
  if (project.environmentId !== undefined) useRail.getState().setRemoteHidden(project.id, hiddenAt)
  if (hidden && workspace.projectFilter === project.id) workspace.setProjectFilter(null)
}

export const hideProject = (project: Project) => {
  const { name } = project
  setProjectHidden(project, true)
  toast(t`${name} is hidden. Its agents keep running.`, {
    action: { label: t`Undo`, onClick: () => setProjectHidden(project, false) }
  })
}

// The terminal panel shows the tabs of the location in front, so the folder comes to the front first.
export const openTerminalAt = (folder: string, key: string) => {
  leaveFullPage()
  useWorkspace.getState().setActiveProjectKey(key)
  newTerminal(folder, key)
  useLayout.getState().setTerminalOpen(true)
}
