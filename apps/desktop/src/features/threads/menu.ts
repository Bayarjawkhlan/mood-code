export type ThreadMenuEntry =
  | 'location'
  | 'projectSettings'
  | 'fork'
  | 'job'
  | 'separator'
  | 'branch'
  | 'commitPush'
  | 'commit'
  | 'push'
  | 'pullRequests'
  | 'createPullRequest'
  | 'changes'
  | 'worktree'
  | 'closeSplit'

export type ThreadMenuContext = {
  hasLocation: boolean
  hasProject: boolean
  canFork: boolean
  hasJobEntry: boolean
  isRepo: boolean
  isGithubOn: boolean
  hasSummary: boolean
  isWorktree: boolean
  canCloseSplit: boolean
}

const withoutStraySeparators = (entries: Array<ThreadMenuEntry>) => {
  const kept: Array<ThreadMenuEntry> = []
  for (const entry of entries) {
    if (entry === 'separator' && (kept.length === 0 || kept.at(-1) === 'separator')) continue
    kept.push(entry)
  }
  return kept.at(-1) === 'separator' ? kept.slice(0, -1) : kept
}

// A worktree thread makes its pull request from the Worktree group, so the git group offers one only without it.
export const threadMenuEntries = (context: ThreadMenuContext): Array<ThreadMenuEntry> => {
  const entries: Array<ThreadMenuEntry> = []
  if (context.hasLocation) entries.push('location')
  if (context.hasLocation && context.hasProject) entries.push('projectSettings')
  if (context.canFork) entries.push('fork')
  if (context.hasJobEntry) entries.push('job')
  entries.push('separator')
  if (context.isRepo) {
    entries.push('branch', 'commitPush', 'commit', 'push')
    if (context.isGithubOn) entries.push('pullRequests')
    if (context.isGithubOn && !context.isWorktree) entries.push('createPullRequest')
    if (context.hasSummary) entries.push('changes')
    entries.push('separator')
  }
  if (context.isWorktree) entries.push('worktree')
  if (context.canCloseSplit) entries.push('closeSplit')
  return withoutStraySeparators(entries)
}
