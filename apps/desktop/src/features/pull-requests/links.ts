import type { PrRef } from '@/lib/ipc'

export type FoundPullRequest = PrRef & { url: string }

// `www.` and http are accepted; a trailing `/files`, `#discussion…` or `?…` is part of the same pull request.
const PR_URL = /\bhttps?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?![\w])/gi

export const mentionsPullRequest = (text: string) => new RegExp(PR_URL.source, 'i').test(text)

export const findPullRequests = (text: string, repos: ReadonlyArray<string>): Array<FoundPullRequest> => {
  const found: Array<FoundPullRequest> = []
  for (const match of text.matchAll(PR_URL)) {
    const [, owner, name, digits] = match
    if (!owner || !name || !digits) continue
    const repo = repos.find((known) => known.toLowerCase() === `${owner}/${name}`.toLowerCase())
    const number = Number(digits)
    if (!repo || number < 1) continue
    if (found.some((pr) => pr.repo === repo && pr.number === number)) continue
    found.push({ repo, number, url: `https://github.com/${repo}/pull/${number}` })
  }
  return found
}

export const samePullRequest = (a: PrRef, b: PrRef) =>
  a.number === b.number && a.repo.toLowerCase() === b.repo.toLowerCase()
