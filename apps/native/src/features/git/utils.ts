import type { ChangedFileView, GitChangeKind, GitFileView, GitStatusView } from '@mood-code/protocol'

export const CHANGE_LETTERS: Record<GitChangeKind, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflicted: '!'
}

// gh prints the new pull request's web address; GitHub Enterprise hosts keep the same `/owner/repo/pull/n` path.
export function parsePullRequestUrl(url: string): { repo: string; number: number } | null {
  const match = /^https?:\/\/[^/]+\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/.exec(url.trim())
  if (!match) return null
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) }
}

export function changedCount(status: GitStatusView) {
  return status.files.length + status.omitted
}

export function hasChanges(status: GitStatusView | undefined) {
  return status !== undefined && changedCount(status) > 0
}

export function lineCounts(file: Pick<ChangedFileView, 'added' | 'removed'>) {
  return file.added === null || file.removed === null ? null : { added: file.added, removed: file.removed }
}

export function fileName(path: string) {
  return path.split('/').at(-1) ?? path
}

export function folderOf(path: string) {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

// Chosen files the status no longer lists are dropped; files it lists for the first time start chosen.
export function keepChosen(
  previous: ReadonlySet<string> | null,
  files: readonly GitFileView[],
  known: ReadonlySet<string>
) {
  const next = new Set<string>()
  for (const file of files) {
    if (previous === null || previous.has(file.path) || !known.has(file.path)) next.add(file.path)
  }
  return next
}
