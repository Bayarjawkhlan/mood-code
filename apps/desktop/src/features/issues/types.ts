import type { IssueQuery, LinearQuery } from '@/lib/ipc'

export type IssueFilters = Omit<IssueQuery, 'after'>

export type LinearFilters = Omit<LinearQuery, 'after' | 'teamId'>

export type GhProblem = 'missing' | 'signedOut'
