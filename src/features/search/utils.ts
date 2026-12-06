import { EditorView } from '@codemirror/view'

import { revealInFile } from '@/features/editor/utils'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { ipc, type SearchFile, type SearchMatch, type SearchQuery } from '@/lib/ipc'

import { useSearch } from './store'

type SearchState = ReturnType<typeof useSearch.getState>

const splitGlobs = (text: string) =>
  text
    .split(',')
    .map((glob) => glob.trim())
    .filter(Boolean)

const queryOf = (state: SearchState): SearchQuery => ({
  pattern: state.query,
  ...state.options,
  include: state.showFilters ? splitGlobs(state.include) : [],
  exclude: state.showFilters ? splitGlobs(state.exclude) : []
})

export const searchKey = (root: string, state: SearchState) => JSON.stringify([root, queryOf(state)])

let nextSearchId = 0
let incoming: Array<SearchFile> = []
let flushFrame = 0

const flush = () => {
  flushFrame = 0
  if (incoming.length === 0) return
  const batch = incoming
  incoming = []
  useSearch.setState((state) => ({ files: [...state.files, ...batch] }))
}

const dropIncoming = () => {
  cancelAnimationFrame(flushFrame)
  flushFrame = 0
  incoming = []
}

// A fresh id makes hits still in flight from the cancelled search fail the `searchId` check and be dropped.
export const cancelSearch = () => {
  const { searchId, status } = useSearch.getState()
  if (status !== 'searching') return
  ipc.searchCancel(searchId).catch((error: unknown) => console.error('Search cancel failed', error))
  dropIncoming()
  useSearch.setState({ status: 'idle', searchedKey: null, searchId: ++nextSearchId })
}

export const startSearch = async (root: string) => {
  cancelSearch()
  dropIncoming()
  const state = useSearch.getState()
  const key = searchKey(root, state)
  if (!state.query) {
    useSearch.setState({ searchedKey: key, status: 'idle', files: [], limited: false, error: null })
    return
  }
  const id = ++nextSearchId
  useSearch.setState({ searchId: id, searchedKey: key, status: 'searching', files: [], limited: false, error: null })
  try {
    const summary = await ipc.searchStart(id, root, queryOf(state), (file) => {
      if (useSearch.getState().searchId !== id) return
      incoming.push(file)
      if (flushFrame === 0) flushFrame = requestAnimationFrame(flush)
    })
    if (useSearch.getState().searchId !== id) return
    flush()
    useSearch.setState({ status: summary.cancelled ? 'idle' : 'done', limited: summary.limited })
  } catch (error) {
    if (useSearch.getState().searchId !== id) return
    useSearch.setState({ status: 'error', error: String(error), files: [] })
  }
}

export const openMatch = (path: string, match: SearchMatch) =>
  revealInFile(path, { line: match.line, column: match.column, length: match.length })

export const previewParts = (match: SearchMatch) => {
  const end = match.previewColumn + match.length
  return {
    before: match.preview.slice(0, match.previewColumn),
    hit: match.preview.slice(match.previewColumn, end),
    after: match.preview.slice(end)
  }
}

export const relativeFolder = (root: string, path: string) => {
  const relative = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
  const slash = relative.lastIndexOf('/')
  return slash === -1 ? '' : relative.slice(0, slash)
}

export const countLabel = (count: number, noun: string) => `${count} ${count === 1 ? noun : `${noun}s`}`

export const sortedFiles = (files: Array<SearchFile>) => [...files].sort((a, b) => a.path.localeCompare(b.path))

const editorSelection = (target: Element | null) => {
  const host =
    target?.closest<HTMLElement>('.cm-editor') ??
    document.querySelector<HTMLElement>('[data-shortcut-context="editor"] .cm-editor')
  const view = host ? EditorView.findFromDOM(host) : null
  if (!view) return null
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to)
  return text && !text.includes('\n') ? text : null
}

registerCommands([
  {
    id: 'view.search',
    title: 'Search in files',
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyF'),
    when: 'always',
    run: ({ target }) => {
      useSearch.getState().requestFocus(editorSelection(target))
      useLayout.getState().showRightSidebar('search')
    }
  }
])
