import type { ProjectView, SnoozeOption, ThreadSummary } from '@mood-code/protocol'
import { create } from 'zustand'

type ThreadsState = {
  threads: Record<string, ThreadSummary>
  projects: Array<ProjectView>
  snoozeOptions: Array<SnoozeOption>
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

export function setThreads(list: Array<ThreadSummary>) {
  useThreads.setState({ threads: Object.fromEntries(list.map((thread) => [thread.id, thread])), loaded: true, error: null })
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
