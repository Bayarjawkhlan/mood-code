import { create } from 'zustand'
import type { LeftOutFiles, RecentEdit, SearchFile, SearchProblem } from '@/lib/ipc'
import { isRecord } from '@/lib/parse'
import { parseHistories, remembered } from './history'
import type { SearchHistories } from './history'
import type {
  ChangesPlan,
  HistoryField,
  ListedSearch,
  PlacesList,
  ReplacePlan,
  ResultsView,
  SearchOptions,
  SearchStatus,
  ShownReport,
  Ticks
} from './types'

type FocusRequest = 'query' | 'replacement'

type SearchStore = {
  query: string
  replacement: string
  options: SearchOptions
  showReplace: boolean
  showFilters: boolean
  include: string
  exclude: string
  openOnly: boolean
  ignoredFiles: boolean
  view: ResultsView
  histories: SearchHistories
  pendingFocus: FocusRequest | null
  searchId: number
  searchedKey: string | null
  // Null while a search runs and after one that failed: the files on screen are then nobody's to replace.
  listed: ListedSearch | null
  status: SearchStatus
  files: Array<SearchFile>
  limited: boolean
  leftOut: Array<LeftOutFiles>
  problem: SearchProblem | null
  error: string | null
  ticks: Ticks
  collapsed: ReadonlySet<string>
  // Files whose matches were all replaced, by the version that wrote. They stay off the list until they change again.
  replaced: Readonly<Record<string, string>>
  // Counting to the end of a search the list cut short, before the question.
  isCounting: boolean
  plan: ReplacePlan | null
  writing: { id: number; root: string; done: number; total: number } | null
  report: ShownReport | null
  recent: Array<RecentEdit>
  // The file whose diff is open.
  reviewing: string | null
  places: PlacesList | null
  changes: ChangesPlan | null
  setQuery: (query: string) => void
  setReplacement: (replacement: string) => void
  toggleOption: (id: keyof SearchOptions) => void
  setShowReplace: (showReplace: boolean) => void
  setShowFilters: (showFilters: boolean) => void
  setInclude: (include: string) => void
  setExclude: (exclude: string) => void
  setOpenOnly: (openOnly: boolean) => void
  setIgnoredFiles: (ignoredFiles: boolean) => void
  setView: (view: ResultsView) => void
  setTicks: (ticks: Ticks) => void
  setCollapsed: (collapsed: ReadonlySet<string>) => void
  setPlan: (plan: ReplacePlan | null) => void
  setReport: (report: ShownReport | null) => void
  setReviewing: (path: string | null) => void
  setPlaces: (places: PlacesList | null) => void
  setChanges: (changes: ChangesPlan | null) => void
  remember: (root: string, used: Partial<Record<HistoryField, string>>) => void
  requestFocus: (prefill: string | null, field?: FocusRequest) => void
  clearFocusRequest: () => void
}

export const useSearch = create<SearchStore>()((set) => ({
  query: '',
  replacement: '',
  options: { matchCase: false, wholeWord: false, isRegex: false, preserveCase: false },
  showReplace: false,
  showFilters: false,
  include: '',
  exclude: '',
  openOnly: false,
  ignoredFiles: false,
  view: 'list',
  histories: {},
  pendingFocus: null,
  searchId: 0,
  searchedKey: null,
  listed: null,
  status: 'idle',
  files: [],
  limited: false,
  leftOut: [],
  problem: null,
  error: null,
  ticks: {},
  collapsed: new Set(),
  replaced: {},
  isCounting: false,
  plan: null,
  writing: null,
  report: null,
  recent: [],
  reviewing: null,
  places: null,
  changes: null,
  setQuery: (query) => set({ query }),
  setReplacement: (replacement) => set({ replacement }),
  toggleOption: (id) => set((state) => ({ options: { ...state.options, [id]: !state.options[id] } })),
  setShowReplace: (showReplace) => set({ showReplace }),
  setShowFilters: (showFilters) => set({ showFilters }),
  setInclude: (include) => set({ include }),
  setExclude: (exclude) => set({ exclude }),
  setOpenOnly: (openOnly) => set({ openOnly }),
  setIgnoredFiles: (ignoredFiles) => set({ ignoredFiles }),
  setView: (view) => set({ view }),
  // The rows on the screen are still those of the last search until the new one is through.
  setTicks: (ticks) => set((state) => (state.listed === null ? state : { ticks })),
  setCollapsed: (collapsed) => set({ collapsed }),
  setPlan: (plan) => set({ plan }),
  setReport: (report) => set({ report }),
  setReviewing: (reviewing) => set({ reviewing }),
  setPlaces: (places) => set({ places, changes: null }),
  setChanges: (changes) => set({ changes }),
  remember: (root, used) => set((state) => ({ histories: remembered(state.histories, root, used) })),
  requestFocus: (prefill, field = 'query') =>
    set((state) => ({
      places: null,
      changes: null,
      pendingFocus: field,
      showReplace: field === 'replacement' || state.showReplace,
      query: prefill ?? state.query
    })),
  clearFocusRequest: () => set({ pendingFocus: null })
}))

export const PERSISTED_SEARCH_KEYS = ['histories', 'view'] as const

export const searchSnapshot = () => {
  const { histories, view } = useSearch.getState()
  return { histories, view }
}

export const hydrateSearch = (raw: unknown) => {
  if (!isRecord(raw)) return
  useSearch.setState({ histories: parseHistories(raw.histories), view: raw.view === 'tree' ? 'tree' : 'list' })
}
