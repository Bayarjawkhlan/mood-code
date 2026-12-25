import type { IssueRef, IssueRow, IssueSources } from '@mood-code/protocol'
import { create } from 'zustand'

// `key` is the source and filter the list answers, so a cached list is only shown for the ones it was loaded with.
export type IssueList = {
  key: string
  issues: IssueRow[]
  total: number | null
  nextCursor: string | null
  leftOut: number
  fetchedAt: number
}

type IssuesState = { sources: IssueSources | null; list: IssueList | null }

export const useIssues = create<IssuesState>(() => ({ sources: null, list: null }))

export function issueKey(ref: IssueRef) {
  return ref.type === 'github' ? `github:${ref.projectId}:${ref.number}` : `linear:${ref.id}`
}

export function setIssueSources(sources: IssueSources) {
  useIssues.setState({ sources })
}

export function setIssueList(list: IssueList) {
  useIssues.setState({ list })
}

export function appendIssues(key: string, page: Omit<IssueList, 'key' | 'fetchedAt'>) {
  useIssues.setState((state) => {
    if (state.list?.key !== key) return state
    const known = new Set(state.list.issues.map((issue) => issueKey(issue.ref)))
    const added = page.issues.filter((issue) => !known.has(issueKey(issue.ref)))
    const leftOut = state.list.leftOut + page.leftOut
    return { list: { ...state.list, ...page, leftOut, issues: [...state.list.issues, ...added] } }
  })
}

export function resetIssues() {
  useIssues.setState({ sources: null, list: null })
}
