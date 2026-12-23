import type {
  EditLabel,
  EditReport,
  FindQuery,
  LeftOutFiles,
  PreparedEdits,
  ReplacePick,
  SearchFile,
  SearchMatch,
  SearchQuery,
  UndoReport
} from '@/lib/ipc'
import type { SEARCH_TOGGLES } from './constants'

type SearchToggleId = (typeof SEARCH_TOGGLES)[number]['id']

export type SearchOptions = Record<SearchToggleId | 'preserveCase', boolean>

// Each looks at the project on its own, so a file that changes never stops the count behind a question.
export type SearchLane = 'list' | 'refresh' | 'count'

export type SearchStatus = 'idle' | 'searching' | 'done' | 'error'

export type ResultsView = 'list' | 'tree'

// What is not ticked in a file, by the place of each match in it. It holds for one version of the file.
export type Unticked = { version: string; off: 'all' | ReadonlyArray<number> }

export type Ticks = Readonly<Record<string, Unticked>>

export type TickState = 'on' | 'off' | 'some'

export type ResultRow =
  | { kind: 'folder'; id: string; path: string; name: string; depth: number; count: number; isCollapsed: boolean }
  | { kind: 'file'; id: string; file: SearchFile; depth: number; isCollapsed: boolean }
  | { kind: 'match'; id: string; file: SearchFile; match: SearchMatch; index: number; depth: number }

export type HistoryField = 'query' | 'replacement' | 'include' | 'exclude'

export type SearchHistory = Record<HistoryField, ReadonlyArray<string>>

// The finished search the list shows. Only what it found, with its own pattern and replacement, may be replaced.
export type ListedSearch = { root: string; key: string; query: SearchQuery }

export type ReplacedReport = {
  kind: 'replaced'
  root: string
  find: FindQuery
  report: EditReport
  matches: number
  files: number
  // Newest first; a second try adds its own to that of the first.
  undoIds: ReadonlyArray<string>
}

export type ChangedReport = Omit<ReplacedReport, 'kind' | 'find'> & { kind: 'changed'; label: EditLabel }

export type ShownReport =
  | ReplacedReport
  | ChangedReport
  | { kind: 'undone'; root: string; report: UndoReport; files: number }

// A replacement of everything, waiting for the person to say yes.
export type ReplacePlan = {
  listed: ListedSearch
  picks: Array<ReplacePick>
  matches: number
  unsaved: number
  unticked: Array<SearchFile>
  locked: Array<SearchFile>
  leftOut: Array<LeftOutFiles>
  // The other computer could not name every file in one answer.
  isPartial: boolean
}

export type PlacesKind = 'references' | 'implementations' | 'typeDefinitions'

// What a language server found, shown in the place of the search until it is closed.
export type PlacesList = {
  kind: PlacesKind
  name: string
  files: ReadonlyArray<SearchFile>
  collapsed: ReadonlySet<string>
}

// What a language server wants to change, shown in the place of the search until it is applied or closed.
export type ChangesPlan = {
  root: string
  label: EditLabel
  prepared: PreparedEdits
  ticks: Ticks
  collapsed: ReadonlySet<string>
  isWriting: boolean
}
