import type { IssueQuery } from '@/lib/ipc'

export type IssueFilters = Omit<IssueQuery, 'after'>

export type GhProblem = 'missing' | 'signedOut'
