import type { MadeWorktree, Project } from '@/features/workspace/types'
import type { WorktreeEntry } from '@/lib/ipc'

export type WorktreeRequest =
  | { kind: 'merge' | 'delete'; threadId: string }
  // A worktree on disk that no thread uses anymore.
  | { kind: 'deleteUnused'; project: Project; entry: WorktreeEntry }

// What the new-thread composer starts in: the project folder, a new worktree from `base`, or one that is already there.
export type WorkspaceChoice =
  | { kind: 'checkout' }
  | { kind: 'worktree'; base: string }
  | { kind: 'existing'; worktree: MadeWorktree }
