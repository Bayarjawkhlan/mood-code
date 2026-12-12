import { create } from 'zustand'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { PAGE_TAB_IDS } from './constants'
import type { PageTabId } from './types'

type TabsStore = {
  threadIds: Array<string>
  pages: Array<PageTabId>
  openThread: (threadId: string) => void
  closeThread: (threadId: string) => void
  openPage: (page: PageTabId) => void
  closePage: (page: PageTabId) => void
}

export const useTabs = create<TabsStore>()((set, get) => ({
  threadIds: [],
  pages: [],
  openThread: (threadId) => {
    if (!get().threadIds.includes(threadId)) set((state) => ({ threadIds: [...state.threadIds, threadId] }))
  },
  closeThread: (threadId) => set((state) => ({ threadIds: state.threadIds.filter((id) => id !== threadId) })),
  openPage: (page) => {
    if (!get().pages.includes(page)) set((state) => ({ pages: [...state.pages, page] }))
  },
  closePage: (page) => set((state) => ({ pages: state.pages.filter((id) => id !== page) }))
}))

const isTabbable = (thread: Thread | undefined) =>
  thread !== undefined && thread.archivedAt === null && thread.schedule === undefined

useWorkspace.subscribe((state, previous) => {
  if (state.threads === previous.threads) return
  const { threadIds } = useTabs.getState()
  if (threadIds.length === 0) return
  const byId = new Map(state.threads.map((thread) => [thread.id, thread]))
  const kept = threadIds.filter((id) => isTabbable(byId.get(id)))
  if (kept.length !== threadIds.length) useTabs.setState({ threadIds: kept })
})

export const tabsSnapshot = () => {
  const { threadIds, pages } = useTabs.getState()
  return { threadIds, pages }
}

const isPageTab = (value: unknown): value is PageTabId => PAGE_TAB_IDS.some((page) => page === value)

// States saved before tabs open one tab per thread shown in a split.
export const hydrateTabs = (data: unknown, threads: Array<Thread>, splitThreadIds: Array<string>) => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const stored = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null
  const rawIds = Array.isArray(stored?.threadIds) ? stored.threadIds : splitThreadIds
  const rawPages = Array.isArray(stored?.pages) ? stored.pages : []
  const threadIds = [...new Set(rawIds.filter((id): id is string => typeof id === 'string'))].filter((id) =>
    isTabbable(byId.get(id))
  )
  useTabs.setState({ threadIds, pages: [...new Set(rawPages.filter(isPageTab))] })
}
