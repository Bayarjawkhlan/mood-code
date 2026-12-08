export type WorktreeRequest = { kind: 'merge' | 'delete'; threadId: string }

// What the new-thread composer starts in: the project folder, or a new worktree from `base`.
export type WorkspaceChoice = { kind: 'checkout' } | { kind: 'worktree'; base: string }
