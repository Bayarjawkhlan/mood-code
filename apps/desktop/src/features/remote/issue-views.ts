import { MAX_ISSUE_LABELS, MAX_ISSUE_SEARCH_CHARS } from '@mood-code/protocol'
import type { IssueDetailView, IssueFilter, IssueRow } from '@mood-code/protocol'
import { issuePrompt, linearPrompt, linearState } from '@/features/issues/utils'
import type { IssueDetail, IssueQuery, IssueSummary, LinearIssue, LinearQuery } from '@/lib/ipc'
import { clipBytes } from './clip'
import { ISSUE_COMMENTS_MAX, ISSUE_COMMENT_MAX_BYTES, MESSAGE_TEXT_MAX_BYTES } from './constants'

const millis = (iso: string) => {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? 0 : at
}

const MAX_CURSOR_CHARS = 500

const CONTROL = /\p{Cc}/u

const filterProblem = ({ search = '', labels = [] }: IssueFilter, after: string | null) => {
  if (search.length > MAX_ISSUE_SEARCH_CHARS || CONTROL.test(search)) return 'That cannot be searched for.'
  if (after !== null && (after.length > MAX_CURSOR_CHARS || CONTROL.test(after))) return 'That is no page.'
  if (labels.length > MAX_ISSUE_LABELS) return `Pick at most ${MAX_ISSUE_LABELS} labels.`
  // A quote would end the label and let what follows widen the search.
  return labels.some((label) => label.trim() === '' || /["\\]/.test(label) || CONTROL.test(label))
    ? 'That label cannot be searched for.'
    : null
}

export type Asked<Query> = { query: Query } | { problem: string }

export const toGithubQuery = (filter: IssueFilter, after: string | null): Asked<IssueQuery> => {
  const { status, search = '', assignedToMe = false, createdByMe = false, sort = 'newest', labels = [] } = filter
  const problem = filterProblem(filter, after)
  if (problem !== null) return { problem }
  if (status === 'backlog') return { problem: 'GitHub has no backlog.' }
  return { query: { search, sort, state: status, assignedToMe, createdByMe, labels, after } }
}

export const toLinearQuery = (teamId: string, filter: IssueFilter, after: string | null): Asked<LinearQuery> => {
  const { status, search = '', assignedToMe = false, createdByMe = false, sort, labels = [] } = filter
  const problem = filterProblem(filter, after)
  if (problem !== null) return { problem }
  if (sort !== undefined || labels.length > 0) return { problem: 'Linear issues have no order or labels to pick.' }
  return {
    query: { teamId, search, status: status === 'open' ? 'active' : status, assignedToMe, createdByMe, after }
  }
}

const labelsOf = (labels: IssueSummary['labels']) => labels.map(({ name, color }) => ({ name, color }))

type Listed = { jobId: string | null }

export const toGithubRow = (
  issue: Omit<IssueSummary, 'comments'> & { comments: number },
  { projectId, jobId }: Listed & { projectId: string }
): IssueRow => ({
  ref: { type: 'github', projectId, number: issue.number },
  key: `#${issue.number}`,
  title: issue.title,
  state: issue.state,
  stateName: null,
  url: issue.url,
  updatedAt: millis(issue.updatedAt),
  author: issue.author,
  comments: issue.comments,
  labels: labelsOf(issue.labels),
  jobId
})

export const toLinearRow = (issue: LinearIssue, { jobId }: Listed): IssueRow => ({
  ref: { type: 'linear', id: issue.id },
  key: issue.key,
  title: issue.title,
  state: linearState(issue.stateType),
  stateName: issue.state,
  url: issue.url,
  updatedAt: millis(issue.updatedAt),
  author: issue.author,
  comments: 0,
  labels: labelsOf(issue.labels),
  jobId
})

const bodyOf = (text: string) => {
  const body = clipBytes(text, MESSAGE_TEXT_MAX_BYTES)
  return { body: body.text, bodyTruncated: body.truncated }
}

export const toGithubDetail = (issue: IssueDetail, listed: Listed & { projectId: string }): IssueDetailView => ({
  issue: toGithubRow({ ...issue, comments: issue.comments.length }, listed),
  own: issue.isOwn,
  assignees: issue.assignees,
  ...bodyOf(issue.body),
  comments: issue.comments.slice(-ISSUE_COMMENTS_MAX).map(({ author, body, createdAt }) => ({
    author,
    body: clipBytes(body, ISSUE_COMMENT_MAX_BYTES).text,
    at: millis(createdAt)
  })),
  prompt: issuePrompt(issue)
})

export const toLinearDetail = (issue: LinearIssue, listed: Listed): IssueDetailView => ({
  issue: toLinearRow(issue, listed),
  own: issue.isOwn,
  assignees: [],
  ...bodyOf(issue.body),
  comments: [],
  prompt: linearPrompt(issue)
})
