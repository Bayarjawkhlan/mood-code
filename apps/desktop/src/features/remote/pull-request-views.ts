import type {
  MergeMethod,
  PullRequestAction,
  PullRequestActivity,
  PullRequestDetail,
  PullRequestFile,
  PullRequestScope,
  PullRequestStateFilter,
  PullRequestSummary
} from '@mood-code/protocol'
import type { PrAction, PrDetail, PrFile, PrStateFilter, PrSummary, PrView, TimelineEntry } from '@/lib/ipc'

// A frame holds 4 MiB; one file's patch past the first cap, or the whole reply past the second, goes without its diff.
export const PULL_REQUEST_PATCH_MAX_BYTES = 256 * 1024
export const PULL_REQUEST_PATCHES_MAX_BYTES = 2 * 1024 * 1024

const encoder = new TextEncoder()

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/

export const VIEWS: Record<PullRequestScope, PrView> = { all: 'all', mine: 'mine', reviewRequested: 'reviewRequested' }

export const STATES: Record<PullRequestStateFilter, PrStateFilter> = {
  open: 'open',
  closed: 'closed',
  merged: 'merged',
  all: 'all'
}

const millis = (iso: string) => {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? 0 : at
}

// Null when a label or login would let the phone widen the search past the projects' repositories.
export const searchText = (labels: ReadonlyArray<string>, author: string | null) => {
  if (author !== null && !LOGIN.test(author)) return null
  if (labels.some((label) => label.trim().length === 0 || /["\\]/.test(label))) return null
  return [...labels.map((label) => `label:"${label}"`), ...(author === null ? [] : [`author:${author}`])].join(' ')
}

export const toSummary = (pr: PrSummary): PullRequestSummary => ({
  repo: pr.repo,
  number: pr.number,
  title: pr.title,
  state: pr.state,
  url: pr.url,
  author: pr.author,
  createdAt: millis(pr.createdAt),
  updatedAt: millis(pr.updatedAt),
  headRef: pr.headRef,
  baseRef: pr.baseRef,
  comments: pr.comments,
  labels: pr.labels.map((label) => ({ name: label.name, color: label.color })),
  checks: pr.checks,
  review: pr.review
})

const toActivity = (entry: TimelineEntry): PullRequestActivity => {
  switch (entry.type) {
    case 'opened':
      return { type: 'opened', at: millis(entry.at), author: entry.author }
    case 'commit':
      return { type: 'commit', at: millis(entry.at), oid: entry.oid, headline: entry.headline, author: entry.author }
    case 'comment':
      return { type: 'comment', at: millis(entry.at), author: entry.author, body: entry.body }
    case 'review':
      return { type: 'review', at: millis(entry.at), author: entry.author, state: entry.state, body: entry.body }
    case 'merged':
      return { type: 'merged', at: millis(entry.at), author: entry.author }
    case 'closed':
      return { type: 'closed', at: millis(entry.at) }
  }
}

// Patches past either cap go out as null, so one reply stays well under a frame.
export const toFiles = (files: ReadonlyArray<PrFile>): Array<PullRequestFile> => {
  let budget = PULL_REQUEST_PATCHES_MAX_BYTES
  return files.map((file) => {
    const size = file.patch === null ? 0 : encoder.encode(file.patch).length
    const fits = file.patch !== null && size <= PULL_REQUEST_PATCH_MAX_BYTES && size <= budget
    if (fits) budget -= size
    return {
      path: file.path,
      previousPath: file.previousPath,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      patch: fits ? file.patch : null
    }
  })
}

export const toDetail = (pr: PrDetail, files: ReadonlyArray<PrFile> | null): PullRequestDetail => {
  const methods: Array<MergeMethod> = (['squash', 'merge', 'rebase'] as const).filter((method) => pr.merge[method])
  return {
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    url: pr.url,
    author: pr.author,
    createdAt: millis(pr.createdAt),
    updatedAt: millis(pr.updatedAt),
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    body: pr.body,
    labels: pr.labels.map((label) => ({ name: label.name, color: label.color })),
    reviewers: pr.reviewers,
    checks: pr.checks.map((check) => ({
      name: check.name,
      workflow: check.workflow,
      state: check.state,
      url: check.url
    })),
    review: pr.review,
    activity: pr.timeline.map(toActivity),
    files: files === null ? null : toFiles(files),
    merge: { methods, deleteBranch: pr.merge.deleteBranch, canMerge: pr.merge.canMerge },
    viewer: pr.viewer
  }
}

export const toPrAction = (action: PullRequestAction, leaveOutCredits: boolean): PrAction => {
  switch (action.type) {
    case 'merge':
      return { type: 'merge', method: action.method, deleteBranch: action.deleteBranch, leaveOutCredits }
    case 'approve':
      return { type: 'approve', body: action.body }
    case 'requestChanges':
      return { type: 'requestChanges', body: action.body }
    case 'comment':
      return { type: 'comment', body: action.body }
  }
}
