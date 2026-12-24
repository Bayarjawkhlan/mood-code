import type { GitBranches, GitStatus } from '@/lib/ipc'
import { isInside } from './targets'
import type { WorkspaceChoice } from './types'

// Untracked files stay where they are when a folder switches branches.
export const uncommittedCount = (status: GitStatus) => status.files.filter((file) => file.code !== '??').length

export const branchToSwitchTo = (workspace: WorkspaceChoice, branches: GitBranches | null) =>
  workspace.kind === 'checkout' && workspace.branch !== undefined && workspace.branch !== branches?.current
    ? workspace.branch
    : null

// Null when the folder is on no branch. A project can be a subfolder of the repository, and a switch moves all of it.
export const repositoryRoot = ({ branches }: GitBranches) =>
  branches.find((branch) => branch.isCurrent && !branch.isRemote)?.worktreePath ?? null

// A worktree can lie inside the repository's folder and still has a branch of its own.
export const switchesWith = (folder: string, branches: GitBranches) => {
  const root = repositoryRoot(branches)
  if (root === null || !isInside(folder, root)) return false
  return !branches.branches.some(
    ({ worktreePath }) =>
      worktreePath !== null && worktreePath !== root && isInside(worktreePath, root) && isInside(folder, worktreePath)
  )
}

// The default branch first, then the newest. Git allows a branch in one checkout at a time.
export const branchOptions = ({ branches, defaultBranch }: GitBranches, hidden: ReadonlySet<string> = new Set()) =>
  branches
    .filter((branch) => !branch.isRemote && !hidden.has(branch.name))
    .toSorted((a, b) => Number(b.name === defaultBranch) - Number(a.name === defaultBranch))
    .map(({ name, isCurrent, worktreePath }) => ({ name, isElsewhere: !isCurrent && worktreePath !== null }))
