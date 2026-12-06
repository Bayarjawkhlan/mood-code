import type { IssueState } from '@/lib/ipc'

import type { IssueFilters } from './types'

export const SEARCH_DEBOUNCE_MS = 300

export const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'comments', label: 'Most commented' }
] as const

export const STATE_OPTIONS = [
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' }
] as const

export const DEFAULT_FILTERS: IssueFilters = {
  search: '',
  sort: 'newest',
  state: 'open',
  assignedToMe: false,
  createdByMe: false,
  labels: []
}

export const GH_SETUP = {
  missing: { title: 'The GitHub CLI is not installed', command: 'brew install gh' },
  signedOut: { title: 'The GitHub CLI is not signed in', command: 'gh auth login' }
} as const

export const ISSUE_STATE_LABELS: Record<IssueState, string> = {
  open: 'Open',
  completed: 'Closed',
  notPlanned: 'Closed as not planned'
}
