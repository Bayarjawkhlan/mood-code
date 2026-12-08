import type {
  Command,
  PullRequestRepo,
  PullRequestScope,
  PullRequestStateFilter,
  PullRequestSummary
} from '@mood-code/protocol'

export type PullRequestFilters = {
  state: PullRequestStateFilter
  scope: PullRequestScope
  label: string | null
  author: string | null
  projectId: string | null
}

export const DEFAULT_FILTERS: PullRequestFilters = {
  state: 'open',
  scope: 'all',
  label: null,
  author: null,
  projectId: null
}

export function listCommand(
  filters: PullRequestFilters,
  after: string | null
): Extract<Command, { type: 'listPullRequests' }> {
  return {
    type: 'listPullRequests',
    state: filters.state,
    scope: filters.scope,
    ...(filters.label !== null && { labels: [filters.label] }),
    ...(filters.author !== null && { author: filters.author }),
    ...(filters.projectId !== null && { projectIds: [filters.projectId] }),
    ...(after !== null && { after })
  }
}

export function filtersKey(filters: PullRequestFilters) {
  return JSON.stringify(filters)
}

export function isFiltered(filters: PullRequestFilters) {
  return filtersKey(filters) !== filtersKey(DEFAULT_FILTERS)
}

// Menus offer what the loaded pull requests carry, plus the current pick so it can be cleared.
export function seenLabels(pullRequests: readonly PullRequestSummary[], picked: string | null) {
  const names = new Set(pullRequests.flatMap((pr) => pr.labels.map((label) => label.name)))
  if (picked !== null) names.add(picked)
  return [...names].sort((a, b) => a.localeCompare(b))
}

export function seenAuthors(pullRequests: readonly PullRequestSummary[], viewer: string, picked: string | null) {
  const logins = new Set(pullRequests.flatMap((pr) => (pr.author === null ? [] : [pr.author])))
  if (viewer) logins.add(viewer)
  if (picked !== null) logins.add(picked)
  return [...logins].sort((a, b) => a.localeCompare(b))
}

export function repoProject(repos: readonly PullRequestRepo[], repo: string) {
  return repos.find((candidate) => candidate.repo.toLowerCase() === repo.toLowerCase())
}

export type PatchLine =
  | { kind: 'hunk'; text: string }
  | { kind: 'add' | 'remove' | 'context'; text: string; oldLine: number | null; newLine: number | null }

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

export function parsePatch(patch: string): PatchLine[] {
  const lines: PatchLine[] = []
  let oldLine = 0
  let newLine = 0
  for (const raw of patch.split('\n')) {
    const hunk = HUNK.exec(raw)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      lines.push({ kind: 'hunk', text: raw })
      continue
    }
    if (raw === '' || raw.startsWith('\\')) continue
    if (raw.startsWith('+')) {
      lines.push({ kind: 'add', text: raw.slice(1), oldLine: null, newLine })
      newLine++
    } else if (raw.startsWith('-')) {
      lines.push({ kind: 'remove', text: raw.slice(1), oldLine, newLine: null })
      oldLine++
    } else if (lines.length > 0) {
      lines.push({ kind: 'context', text: raw.slice(1), oldLine, newLine })
      oldLine++
      newLine++
    }
  }
  return lines
}

export function shortRepo(repo: string) {
  return repo.split('/').at(-1) ?? repo
}
