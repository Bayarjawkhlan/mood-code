import { isInside } from '@/features/files/paths'
import type { GitBranch } from '@/lib/ipc'
import type { BranchPlace } from './types'

export const branchPlace = (branch: GitBranch, projectFolder: string | null): BranchPlace => {
  if (branch.isRemote) return null
  if (branch.isCurrent) return 'here'
  const path = branch.worktreePath ?? null
  if (path === null) return null
  return projectFolder !== null && isInside(path, projectFolder) ? 'projectFolder' : 'otherWorktree'
}
