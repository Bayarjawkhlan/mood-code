import type { GitBranchView, GitChangeKind, GitFileView, GitStatusView } from '@mood-code/protocol'
import type { GitBranches, GitChangeStats, GitFile, GitStatus } from '@/lib/ipc'

// Keep a status reply far below the 4 MB frame; the phone shows the count it left out.
const MAX_GIT_FILES = 500
const MAX_GIT_BRANCHES = 200

const CONFLICT_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

const changeKind = (code: string): GitChangeKind => {
  if (code === '??') return 'untracked'
  if (CONFLICT_CODES.has(code)) return 'conflicted'
  if (code.includes('D')) return 'deleted'
  if (code.startsWith('A')) return 'added'
  if (code.includes('R') || code.includes('C')) return 'renamed'
  return 'modified'
}

export const isStaged = (file: GitFile) => file.code[0] !== ' ' && file.code[0] !== '?'

export const toGitStatusView = (
  status: GitStatus,
  branches: GitBranches | null,
  stats: GitChangeStats | null,
  worktree: boolean
): GitStatusView => {
  const byPath = new Map(stats?.files.map((stat) => [stat.path, stat]))
  const current = branches?.branches.find((branch) => branch.isCurrent && !branch.isRemote)
  const files = status.files.slice(0, MAX_GIT_FILES).map((file): GitFileView => ({
    path: file.path,
    change: changeKind(file.code),
    staged: isStaged(file),
    added: byPath.get(file.path)?.added ?? null,
    removed: byPath.get(file.path)?.removed ?? null
  }))
  return {
    isRepo: status.isRepo,
    branch: status.branch,
    upstream: current?.upstream ?? null,
    remote: stats?.remote ?? null,
    defaultBranch: branches?.defaultBranch ?? null,
    ahead: current?.ahead ?? 0,
    behind: current?.behind ?? 0,
    worktree,
    files,
    omitted: Math.max(0, status.files.length - MAX_GIT_FILES)
  }
}

// Local branches first, newest commit first within each group, as the desktop's branch picker lists them.
export const toGitBranchViews = (branches: GitBranches): Array<GitBranchView> =>
  [...branches.branches]
    .sort((a, b) => Number(a.isRemote) - Number(b.isRemote) || b.committedAt - a.committedAt)
    .slice(0, MAX_GIT_BRANCHES)
    .map((branch) => ({
      name: branch.name,
      isRemote: branch.isRemote,
      isCurrent: branch.isCurrent,
      ahead: branch.ahead,
      behind: branch.behind,
      committedAt: branch.committedAt * 1000
    }))
