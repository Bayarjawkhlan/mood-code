import type { PullRequestDetail, PullRequestRepo, PullRequestSummary } from '@mood-code/protocol'
import { create } from 'zustand'

// `key` is the query the list answers, so a cached list is only shown for the filters it was loaded with.
export type PullRequestList = {
  key: string
  pullRequests: PullRequestSummary[]
  total: number
  nextCursor: string | null
  viewer: string
  repos: PullRequestRepo[]
  fetchedAt: number
}

type PullRequestsState = { list: PullRequestList | null; details: Record<string, PullRequestDetail> }

export const usePullRequests = create<PullRequestsState>(() => ({ list: null, details: {} }))

export function pullRequestKey(repo: string, number: number) {
  return `${repo.toLowerCase()}#${number}`
}

export function setPullRequestList(list: PullRequestList) {
  usePullRequests.setState({ list })
}

export function appendPullRequests(key: string, page: Omit<PullRequestList, 'key' | 'fetchedAt'>) {
  usePullRequests.setState((state) => {
    if (state.list?.key !== key) return state
    const known = new Set(state.list.pullRequests.map((pr) => pullRequestKey(pr.repo, pr.number)))
    const added = page.pullRequests.filter((pr) => !known.has(pullRequestKey(pr.repo, pr.number)))
    return {
      list: { ...state.list, ...page, pullRequests: [...state.list.pullRequests, ...added] }
    }
  })
}

export function setPullRequestDetail(detail: PullRequestDetail) {
  usePullRequests.setState((state) => ({
    details: { ...state.details, [pullRequestKey(detail.repo, detail.number)]: detail }
  }))
}

export function usePullRequestDetail(repo: string, number: number) {
  return usePullRequests((state) => state.details[pullRequestKey(repo, number)])
}

export function resetPullRequests() {
  usePullRequests.setState({ list: null, details: {} })
}
