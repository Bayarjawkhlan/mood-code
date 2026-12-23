import type { GitBranches, GitStatus } from '@/lib/ipc'
import type { WorkspaceChoice } from './types'

// Untracked files stay where they are when a folder switches branches.
export const uncommittedCount = (status: GitStatus) => status.files.filter((file) => file.code !== '??').length

export const branchToSwitchTo = (workspace: WorkspaceChoice, branches: GitBranches | null) =>
  workspace.kind === 'checkout' && workspace.branch !== undefined && workspace.branch !== branches?.current
    ? workspace.branch
    : null

// The default branch first, then the newest. Git allows a branch in one checkout at a time.
export const branchOptions = ({ branches, defaultBranch }: GitBranches) =>
  branches
    .filter((branch) => !branch.isRemote)
    .toSorted((a, b) => Number(b.name === defaultBranch) - Number(a.name === defaultBranch))
    .map(({ name, isCurrent, worktreePath }) => ({ name, isElsewhere: !isCurrent && worktreePath !== null }))
