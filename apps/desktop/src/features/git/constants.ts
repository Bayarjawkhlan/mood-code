import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { ChangeGroup, CommitPlan, GitChange } from './types'

export const CHANGE_TEXT: Record<GitChange, string> = {
  modified: 'text-git-modified',
  added: 'text-git-added',
  untracked: 'text-git-added',
  renamed: 'text-git-added',
  deleted: 'text-git-deleted',
  ignored: 'text-muted-foreground'
}

export const CHANGE_LABELS: Record<GitChange, MessageDescriptor> = {
  modified: msg`modified`,
  added: msg`added`,
  untracked: msg`untracked`,
  renamed: msg`renamed`,
  deleted: msg`deleted`,
  ignored: msg`ignored`
}

export const GROUP_TITLES: Record<ChangeGroup, MessageDescriptor> = { staged: msg`Staged`, unstaged: msg`Changes` }

export const PLAN_LABELS: Record<CommitPlan, MessageDescriptor> = {
  commit: msg`Commit`,
  commitPush: msg`Commit & push`,
  createPr: msg`Commit, push & create PR`
}
