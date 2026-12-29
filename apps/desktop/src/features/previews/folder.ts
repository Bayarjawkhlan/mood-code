import { useMemo } from 'react'
import { isRemote } from '@/features/environments/utils'
import { threadRootIn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'

// `there` is what the agent calls the folder. On another computer that is not the path it has here.
export type PreviewFolder = { root: string; there: string }

// A worktree on another computer is in no project this one can read, so its files get no cards.
export const usePreviewFolder = (threadId: string): PreviewFolder | null => {
  const root = useWorkspace(({ threads, projects }) => {
    const thread = threads.find(({ id }) => id === threadId)
    if (!thread) return null
    if (!isRemote(thread)) return threadRootIn(projects, thread)
    return thread.worktree ? null : (projects.find(({ id }) => id === thread.projectId)?.path ?? null)
  })
  const there = useWorkspace(({ projects }) => projects.find(({ path }) => path === root)?.remotePath)

  return useMemo(() => (root === null ? null : { root, there: there ?? root }), [root, there])
}
