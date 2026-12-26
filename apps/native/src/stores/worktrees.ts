import type { RemovedWorktreeView, WorktreeView } from '@mood-code/protocol'
import { create } from 'zustand'

export const EVERY_PROJECT = '*'

type Listed = { worktrees: WorktreeView[]; removed: RemovedWorktreeView[]; hasSizes: boolean }

type WorktreesState = { lists: Record<string, Listed>; sizes: Record<string, number> }

// By project id, or EVERY_PROJECT.
export const useWorktrees = create<WorktreesState>(() => ({ lists: {}, sizes: {} }))

export const worktreeKey = ({ projectId, id }: Pick<WorktreeView, 'projectId' | 'id'>) => `${projectId} ${id}`

// Sizes come later than the list, so the last ones known stay until then.
export function setWorktrees(scope: string, worktrees: WorktreeView[], removed: RemovedWorktreeView[]) {
  useWorktrees.setState((state) => {
    const sizes = { ...state.sizes }
    for (const worktree of worktrees) if (worktree.size !== null) sizes[worktreeKey(worktree)] = worktree.size
    const hasSizes = worktrees.every((worktree) => worktree.size !== null || worktree.missing)
    return { sizes, lists: { ...state.lists, [scope]: { worktrees, removed, hasSizes } } }
  })
}

export function resetWorktrees() {
  useWorktrees.setState({ lists: {}, sizes: {} })
}
