import type { ResultFor, ThreadHit } from '@mood-code/protocol'

// Null is the paired desktop itself, whose first page names the environments to search after it.
type Source = { environmentId: string | null; name: string | null; cursor: string | null }

export type SearchState = { hits: ThreadHit[]; sources: Source[]; failed: string[] }

export const SEARCH_START: SearchState = {
  hits: [],
  sources: [{ environmentId: null, name: null, cursor: null }],
  failed: []
}

const matchKey = ({ itemId, subThreadId }: ThreadHit['matches'][number]) => `${subThreadId ?? ''} ${itemId}`

// A long thread can come again on a later page with more of its matches.
function addHits(known: readonly ThreadHit[], found: readonly ThreadHit[]) {
  const hits = known.slice()
  for (const hit of found) {
    const index = hits.findIndex((one) => one.thread.id === hit.thread.id)
    const before = hits[index]
    if (!before) {
      hits.push(hit)
      continue
    }
    const seen = new Set(before.matches.map(matchKey))
    hits[index] = {
      ...hit,
      titleMatch: before.titleMatch || hit.titleMatch,
      matches: [...before.matches, ...hit.matches.filter((match) => !seen.has(matchKey(match)))]
    }
  }
  return hits
}

export function takePage(state: SearchState, page: ResultFor<'searchThreads'>): SearchState {
  const [source, ...rest] = state.sources
  if (!source) return state
  const known = new Set(state.sources.map(({ environmentId }) => environmentId))
  const others =
    source.environmentId === null
      ? page.environments
          .filter(({ environmentId }) => !known.has(environmentId))
          .map(({ environmentId, name }) => ({ environmentId, name, cursor: null }))
      : []
  const next = page.nextCursor === null ? [] : [{ ...source, cursor: page.nextCursor }]
  return { ...state, hits: addHits(state.hits, page.hits), sources: [...next, ...rest, ...others] }
}

// Another computer that cannot be asked is named and left out; the rest still counts.
export function skipSource(state: SearchState): SearchState {
  const [source, ...rest] = state.sources
  if (!source || source.name === null) return state
  return { ...state, sources: rest, failed: [...state.failed, source.name] }
}

const size = ({ hits }: SearchState) => hits.reduce((sum, hit) => sum + 1 + hit.matches.length, 0)

// A page can be empty and the search still go on, so it has to be asked for until there is something new to see.
export const needsMore = (before: SearchState, now: SearchState) => now.sources.length > 0 && size(now) <= size(before)
