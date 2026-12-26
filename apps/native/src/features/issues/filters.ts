import type {
  IssueFilter,
  IssueRef,
  IssueSortBy,
  IssueSource,
  IssueSources,
  IssueStatusFilter
} from '@mood-code/protocol'

export type IssueWho = 'assigned' | 'created'

export type IssueFilters = {
  // `github:<projectId>` or `linear:<teamId>`; null until one is known.
  source: string | null
  status: IssueStatusFilter
  who: IssueWho | null
  sort: IssueSortBy
  label: string | null
  search: string
}

export const DEFAULT_FILTERS: IssueFilters = {
  source: null,
  status: 'open',
  who: null,
  sort: 'newest',
  label: null,
  search: ''
}

const GITHUB = 'github:'
const LINEAR = 'linear:'

export const githubSource = (projectId: string) => `${GITHUB}${projectId}`
export const linearSource = (teamId: string) => `${LINEAR}${teamId}`

export function parseSource(source: string | null): IssueSource | null {
  if (source?.startsWith(GITHUB)) return { type: 'github', projectId: source.slice(GITHUB.length) }
  if (source?.startsWith(LINEAR)) return { type: 'linear', teamId: source.slice(LINEAR.length) }
  return null
}

export function usualSource({ repos, teams }: IssueSources, wanted: string | null): string | null {
  const all = [...repos.map((repo) => githubSource(repo.projectId)), ...teams.map((team) => linearSource(team.id))]
  return wanted !== null && all.includes(wanted) ? wanted : (all[0] ?? null)
}

// GitHub knows no backlog; Linear sorts by no comments and has no labels to pick from here.
export function forSource(filters: IssueFilters, source: string): IssueFilters {
  const isGithub = source.startsWith(GITHUB)
  return {
    ...filters,
    source,
    label: source === filters.source ? filters.label : null,
    ...(isGithub && filters.status === 'backlog' && { status: 'open' }),
    ...(!isGithub && filters.sort === 'comments' && { sort: 'newest' })
  }
}

export function issueFilter({ status, who, sort, label, search }: IssueFilters): IssueFilter {
  const text = search.trim()
  return {
    status,
    sort,
    ...(text !== '' && { search: text }),
    ...(who === 'assigned' && { assignedToMe: true }),
    ...(who === 'created' && { createdByMe: true }),
    ...(label !== null && { labels: [label] })
  }
}

export const filtersKey = (filters: IssueFilters) => JSON.stringify([filters.source, issueFilter(filters)])

export function isFiltered({ status, who, sort, label }: IssueFilters) {
  return status !== 'open' || who !== null || sort !== 'newest' || label !== null
}

export function refParams(ref: IssueRef): Record<string, string> {
  return ref.type === 'github' ? { projectId: ref.projectId, number: String(ref.number) } : { linearId: ref.id }
}

export function parseRef(params: { projectId?: string; number?: string; linearId?: string }): IssueRef | null {
  if (params.linearId !== undefined) return { type: 'linear', id: params.linearId }
  const number = Number(params.number)
  if (params.projectId === undefined || !Number.isInteger(number) || number <= 0) return null
  return { type: 'github', projectId: params.projectId, number }
}
