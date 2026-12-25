import type { ProjectView, SnoozeOption, ThreadSummary } from '@mood-code/protocol'
import { create } from 'zustand'

type ThreadsState = {
  threads: Record<string, ThreadSummary>
  projects: ProjectView[]
  snoozeOptions: SnoozeOption[]
  loaded: boolean
  error: string | null
}

export const useThreads = create<ThreadsState>(() => ({
  threads: {},
  projects: [],
  snoozeOptions: [],
  loaded: false,
  error: null
}))

// A bot's chats and looks live on the bot's page. Its workers are threads of their project like any other.
export function isOnBotPage(thread: Pick<ThreadSummary, 'bot'>) {
  return thread.bot?.role === 'chat' || thread.bot?.role === 'look'
}

const byId = (list: readonly ThreadSummary[]) => Object.fromEntries(list.map((thread) => [thread.id, thread]))

// The desktop lists the threads on bots' pages apart from the others, so each list replaces only its own kind.
function replaceKind(threads: Record<string, ThreadSummary>, list: ThreadSummary[], onBotPage: boolean) {
  const others = Object.values(threads).filter((thread) => isOnBotPage(thread) !== onBotPage)
  return { ...byId(others), ...byId(list) }
}

export function setThreads(list: ThreadSummary[]) {
  useThreads.setState((state) => ({ threads: replaceKind(state.threads, list, false), loaded: true, error: null }))
}

export function setBotThreads(list: ThreadSummary[]) {
  useThreads.setState((state) => ({ threads: replaceKind(state.threads, list, true) }))
}

export function upsertThread(thread: ThreadSummary) {
  useThreads.setState((state) => ({ threads: { ...state.threads, [thread.id]: thread } }))
}

export function patchThread(id: string, patch: Partial<ThreadSummary>) {
  useThreads.setState((state) => {
    const thread = state.threads[id]
    return thread ? { threads: { ...state.threads, [id]: { ...thread, ...patch } } } : state
  })
}

export function removeThread(id: string) {
  useThreads.setState((state) => {
    if (!state.threads[id]) return state
    const { [id]: _removed, ...rest } = state.threads
    return { threads: rest }
  })
}

export function resetThreads() {
  useThreads.setState({ threads: {}, projects: [], snoozeOptions: [], loaded: false, error: null })
}

export function useThread(id: string | undefined) {
  return useThreads((state) => (id ? state.threads[id] : undefined))
}

export function useProject(id: string | null | undefined) {
  return useThreads((state) => (id ? state.projects.find((project) => project.id === id) : undefined))
}
