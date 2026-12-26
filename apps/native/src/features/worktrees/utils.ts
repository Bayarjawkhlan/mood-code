import type { ThreadSummary, WorktreeRef, WorktreeView } from '@mood-code/protocol'

export function worktreeOf(worktrees: readonly WorktreeView[], ref: WorktreeRef) {
  return ref.type === 'listed'
    ? worktrees.find((one) => one.id === ref.worktreeId && one.projectId === ref.projectId)
    : worktrees.find((one) => one.threads.some((thread) => thread.threadId === ref.threadId))
}

// Only a thread can keep a worktree, so one that no thread works in cannot be kept.
export function keeperOf(worktree: WorktreeView): WorktreeRef | null {
  const thread = worktree.threads[0]
  return thread ? { type: 'thread', threadId: thread.threadId } : null
}

export function groupByProject(worktrees: readonly WorktreeView[]) {
  const groups = new Map<string, WorktreeView[]>()
  for (const worktree of worktrees) {
    const group = groups.get(worktree.projectId)
    if (group) group.push(worktree)
    else groups.set(worktree.projectId, [worktree])
  }
  return [...groups].map(([projectId, list]) => ({ projectId, worktrees: list }))
}

export type Standing = 'planned' | 'removed' | 'intoParent' | 'here'

export function standingOf({ worktree }: Pick<ThreadSummary, 'worktree'>): Standing | null {
  if (!worktree) return null
  if (worktree.state !== 'here') return worktree.state
  return worktree.intoParent ? 'intoParent' : 'here'
}
