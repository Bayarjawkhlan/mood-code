import type { EditReport, ReplacePick, SearchFile, SearchMatch, UndoReport } from '@/lib/ipc'
import type { SEARCH_TOGGLES } from './constants'

type SearchToggleId = (typeof SEARCH_TOGGLES)[number]['id']

export type SearchOptions = Record<SearchToggleId | 'preserveCase', boolean>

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

export type ShownReport =
  | { kind: 'replaced'; report: EditReport; matches: number; files: number }
  | { kind: 'undone'; report: UndoReport; files: number }

// A replacement of everything, waiting for the person to say yes.
export type ReplacePlan = {
  picks: Array<ReplacePick>
  matches: number
  unsaved: number
  unticked: Array<SearchFile>
  locked: Array<SearchFile>
}
