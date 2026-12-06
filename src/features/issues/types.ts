import type { IssueQuery } from '@/lib/ipc'

export type IssueFilters = Omit<IssueQuery, 'after'>

export type GhProblem = 'missing' | 'signedOut'

// The text the start page's composer opens with, for the project the session starts in.
export type DraftPrompt = { projectId: string; text: string }
