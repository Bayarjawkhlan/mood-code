import { useEffect, useState } from 'react'
import { useLayout } from '@/features/shell/store'
import { locationKeyOf, useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation, LocationKey, Project, Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { RightSidebarTabId } from './types'

export type Checkout =
  | { kind: 'worktree'; key: LocationKey; path: string; branch: string; thread: Thread; botId: string | null }
  | { kind: 'projectFolder'; key: LocationKey; path: string }

export type LocationMode = 'worktree' | 'projectFolder' | 'pinned'

type SidebarView = {
  isOpen: boolean
  tab: RightSidebarTabId
  isPinned: boolean
  activeKey: LocationKey | null
}

const workerBot = (thread: Thread) => (thread.bot?.role === 'worker' ? thread.bot.botId : null)

export const projectCheckouts = (
  project: Project,
  threads: ReadonlyArray<Thread>,
  activeThreadId: string | null
): Array<Checkout> => {
  const worktrees = threads
    .filter((thread) => thread.projectId === project.id && thread.archivedAt === null && thread.worktree?.path)
    .map((thread) => ({ thread, rank: thread.id === activeThreadId ? 0 : workerBot(thread) === null ? 1 : 2 }))
    .sort((a, b) => a.rank - b.rank || b.thread.updatedAt - a.thread.updatedAt)
  const seen = new Set<string>()
  const checkouts: Array<Checkout> = []
  for (const { thread } of worktrees) {
    const path = thread.worktree?.path
    const branch = thread.worktree?.branch
    if (!path || branch === undefined || seen.has(path)) continue
    seen.add(path)
    checkouts.push({ kind: 'worktree', key: path, path, branch, thread, botId: workerBot(thread) })
  }
  checkouts.push({ kind: 'projectFolder', key: project.id, path: project.path })
  return checkouts
}

export const locationMode = (location: ActiveLocation, isPinned: boolean): LocationMode =>
  isPinned ? 'pinned' : location.branch === undefined ? 'projectFolder' : 'worktree'

export const showsThreadGit = (view: SidebarView, threadKey: LocationKey | null) =>
  view.isOpen && view.tab === 'git' && !view.isPinned && threadKey !== null && view.activeKey === threadKey

export const compactPath = (path: string, home: string | null, keep = 3) => {
  const trimmedHome = home?.replace(/\/$/, '') ?? ''
  const isHome = trimmedHome !== '' && (path === trimmedHome || path.startsWith(`${trimmedHome}/`))
  const prefix = isHome ? '~' : ''
  const rest = isHome ? path.slice(trimmedHome.length) : path
  const parts = rest.split('/').filter(Boolean)
  if (parts.length <= keep + 1) return `${prefix}/${parts.join('/')}`
  return `${prefix}/…/${parts.slice(-keep).join('/')}`
}

const sidebarView = (): SidebarView => {
  const layout = useLayout.getState()
  const workspace = useWorkspace.getState()
  return {
    isOpen: layout.rightSidebarOpen,
    tab: layout.rightSidebarTab,
    isPinned: workspace.locationPinned,
    activeKey: workspace.activeProjectKey
  }
}

export const useShowsThreadGit = (threadId: string) => {
  const threadKey = useWorkspace((state) => {
    const thread = state.threads.find((candidate) => candidate.id === threadId)
    return thread ? locationKeyOf(thread) : null
  })
  const isPinned = useWorkspace((state) => state.locationPinned)
  const activeKey = useWorkspace((state) => state.activeProjectKey)
  const isOpen = useLayout((state) => state.rightSidebarOpen)
  const tab = useLayout((state) => state.rightSidebarTab)
  return showsThreadGit({ isOpen, tab, isPinned, activeKey }, threadKey)
}

export const toggleThreadGit = (threadId: string) => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (!thread) return
  const layout = useLayout.getState()
  if (showsThreadGit(sidebarView(), locationKeyOf(thread))) {
    layout.toggleRightSidebar()
    return
  }
  useWorkspace.getState().followThread(threadId)
  layout.showRightSidebar('git')
}

export const showGitForFocusedThread = () => {
  const threadId = useWorkspace.getState().viewingThreadId
  if (threadId === null) {
    useLayout.getState().showRightSidebar('git')
    return
  }
  toggleThreadGit(threadId)
}

let homePromise: Promise<string | null> | null = null

export const useHomeFolder = () => {
  const [home, setHome] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    homePromise ??= ipc.homeDir().catch(() => null)
    void homePromise.then((path) => {
      if (isCurrent) setHome(path)
    })
    return () => {
      isCurrent = false
    }
  }, [])

  return home
}
