import type { Thread, ThreadWorktree } from '@/features/workspace/types'

export const worktreeTarget = (worktree: ThreadWorktree) => worktree.root ?? worktree.path

export const idleTargets = (threads: ReadonlyArray<Thread>, targets: ReadonlyArray<string>) =>
  targets.filter(
    (target) =>
      !threads.some(
        (thread) =>
          thread.turnStartedAt !== null && thread.worktree !== undefined && worktreeTarget(thread.worktree) === target
      )
  )
