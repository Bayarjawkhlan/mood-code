import type { GitStatusView } from '@mood-code/protocol'
import { create } from 'zustand'

type GitState = { statuses: Record<string, GitStatusView> }

const useGit = create<GitState>(() => ({ statuses: {} }))

export function setGitStatus(threadId: string, status: GitStatusView) {
  useGit.setState((state) => ({ statuses: { ...state.statuses, [threadId]: status } }))
}

export function useGitStatus(threadId: string) {
  return useGit((state) => state.statuses[threadId])
}

export function resetGit() {
  useGit.setState({ statuses: {} })
}
