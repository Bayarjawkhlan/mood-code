import type { MadeWorktree, Project } from '@/features/workspace/types'
import type { WorktreeEntry } from '@/lib/ipc'

export type SwitchBlock = { kind: 'changes'; count: number } | { kind: 'running' } | { kind: 'noBranch' }

export type UnusedWorktree = Pick<WorktreeEntry, 'path' | 'branch'>

export type WorktreeRequest =
  | { kind: 'merge' | 'delete'; threadId: string }
  // A worktree on disk that no thread uses anymore.
  | { kind: 'deleteUnused'; project: Project; entry: UnusedWorktree }

// What the new-thread composer starts in: the project folder, a new worktree from `base`, or one that is already there.
// With `branch`, the project folder switches to it first.
export type WorkspaceChoice =
  | { kind: 'checkout'; branch?: string }
  | { kind: 'worktree'; base: string }
  | { kind: 'existing'; worktree: MadeWorktree }
