import type { CommitPlan, GitChange } from './types'

export const CHANGE_TEXT: Record<GitChange, string> = {
  modified: 'text-git-modified',
  added: 'text-git-added',
  untracked: 'text-git-added',
  renamed: 'text-git-added',
  deleted: 'text-git-deleted',
  ignored: 'text-muted-foreground'
}

export const PLAN_LABELS: Record<CommitPlan, string> = {
  commit: 'Commit',
  commitPush: 'Commit & push',
  createPr: 'Commit, push & create PR'
}
