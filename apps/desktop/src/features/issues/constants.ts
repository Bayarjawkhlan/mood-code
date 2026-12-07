import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { IssueState } from '@/lib/ipc'

import type { IssueFilters } from './types'

export const SEARCH_DEBOUNCE_MS = 300

export const SORT_OPTIONS = [
  { id: 'newest', label: msg`Newest` },
  { id: 'oldest', label: msg`Oldest` },
  { id: 'updated', label: msg`Recently updated` },
  { id: 'comments', label: msg`Most commented` }
] as const

export const STATE_OPTIONS = [
  { id: 'open', label: msg({ message: 'Open', context: 'issue state' }) },
  { id: 'closed', label: msg`Closed` },
  { id: 'all', label: msg`All` }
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
  missing: { title: msg`The GitHub CLI is not installed`, command: 'brew install gh' },
  signedOut: { title: msg`The GitHub CLI is not signed in`, command: 'gh auth login' }
} as const

export const ISSUE_STATE_LABELS: Record<IssueState, MessageDescriptor> = {
  open: msg({ message: 'Open', context: 'issue state' }),
  completed: msg`Closed`,
  notPlanned: msg`Closed as not planned`
}
