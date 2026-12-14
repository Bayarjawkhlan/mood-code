import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { CheckState, PrState, ReviewState } from '@/lib/ipc'
import type { PrFilters } from './types'

export const SEARCH_DEBOUNCE_MS = 300
export const LIST_REFRESH_MS = 60_000
export const LINKED_REFRESH_MS = 5 * 60_000
export const BRANCH_REFRESH_GAP_MS = 15_000
export const BRANCH_RUNNING_REFRESH_MS = 30_000
// Remotes rarely change; a stale list only delays linking a new remote's pull requests.
export const REPOS_CACHE_MS = 5 * 60_000

export const SORT_OPTIONS = [
  { id: 'updated', label: msg`Recently updated` },
  { id: 'created', label: msg`Newest` },
  { id: 'comments', label: msg`Most commented` }
] as const

export const VIEW_OPTIONS = [
  { id: 'mine', label: msg`Mine` },
  { id: 'reviewRequested', label: msg`Review requested` },
  { id: 'allOpen', label: msg`All open` },
  { id: 'closed', label: msg({ message: 'Closed', context: 'pull requests view' }) }
] as const

export const STATE_OPTIONS = [
  { id: 'all', label: msg`All` },
  { id: 'open', label: msg({ message: 'Open', context: 'pull request state' }) },
  { id: 'draft', label: msg`Draft` },
  { id: 'merged', label: msg`Merged` },
  { id: 'closed', label: msg({ message: 'Closed', context: 'pull request state' }) }
] as const

export const DEFAULT_FILTERS: PrFilters = {
  search: '',
  sort: 'updated',
  view: 'mine',
  state: 'open',
  hiddenProjects: []
}

export const PR_STATE_LABELS: Record<PrState, MessageDescriptor> = {
  open: msg({ message: 'Open', context: 'pull request state' }),
  draft: msg`Draft`,
  merged: msg`Merged`,
  closed: msg({ message: 'Closed', context: 'pull request state' })
}

export const PR_STATE_COLORS: Record<PrState, string> = {
  open: 'text-git-added',
  draft: 'text-muted-foreground',
  merged: 'text-violet-400',
  closed: 'text-git-deleted'
}

export const CHECK_STATE_LABELS: Record<CheckState, MessageDescriptor> = {
  pending: msg`Running`,
  passed: msg`Passed`,
  failed: msg`Failed`,
  skipped: msg`Skipped`,
  neutral: msg`Neutral`,
  cancelled: msg`Cancelled`
}

export const REVIEW_STATE_LABELS: Record<ReviewState, MessageDescriptor> = {
  requested: msg`Review requested`,
  approved: msg`Approved`,
  changesRequested: msg`Changes requested`,
  commented: msg`Commented`,
  dismissed: msg`Dismissed`
}

export const MERGE_METHODS = [
  { id: 'squash', label: msg`Squash and merge` },
  { id: 'merge', label: msg`Create a merge commit` },
  { id: 'rebase', label: msg`Rebase and merge` }
] as const
