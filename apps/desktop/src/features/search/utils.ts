import { EditorView } from '@codemirror/view'
import { msg, plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { editUnsavedText, onTextChanged, revealInFile, syncOpenBuffers, unsavedTexts } from '@/features/editor/buffers'
import type { UnsavedText } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { onFilesChanged } from '@/features/environments/utils'
import { isInside, relativeTo } from '@/features/files/paths'
import { useNewThread } from '@/features/new-thread/store'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ActiveLocation } from '@/features/workspace/types'
import type {
  FindQuery,
  LeftFile,
  OpenEdits,
  RecentEdit,
  ReplacePick,
  SearchFile,
  SearchMatch,
  SearchProblem,
  SearchQuery
} from '@/lib/ipc'
import { backendOf } from './backend'
import { MAX_REFRESHED_FILES, REFRESH_DEBOUNCE_MS } from './constants'
import { buildAsk } from './prompt'
import { picksOf, sortedFiles, splitGlobs, tickedIn, withRefreshed } from './results'
import { useSearch } from './store'
import type { Ticks } from './types'

type SearchState = ReturnType<typeof useSearch.getState>

const openPaths = () => [...new Set(useEditor.getState().groups.flatMap((group) => group.tabs.map((tab) => tab.path)))]

export const findQueryOf = ({ query, replacement, options, showReplace }: SearchState): FindQuery => ({
  pattern: query,
  ...options,
  preserveCase: showReplace && options.preserveCase,
  replacement: showReplace ? replacement : null
})

const queryOf = (state: SearchState): SearchQuery => ({
  ...findQueryOf(state),
  include: state.showFilters ? splitGlobs(state.include) : [],
  exclude: state.showFilters ? splitGlobs(state.exclude) : [],
  ignoredFiles: state.showFilters && state.ignoredFiles,
  openFiles: state.showFilters && state.openOnly ? openPaths() : null,
  changedFiles: null,
  countOnly: false
})

export const searchKey = (root: string, state: SearchState) => JSON.stringify([root, queryOf(state)])

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const textsOf = (unsaved: ReadonlyArray<UnsavedText>) => unsaved.map(({ path, text }) => ({ path, text }))

let nextSearchId = 0
let searchedRoot: string | null = null
let searchedText = ''
let incoming: Array<SearchFile> = []
let flushFrame = 0
// The files on screen belong to the search before until the new one has something to show, so the list never blinks.
let isStale = false

const pendingPaths = new Set<string>()
let isRefreshing = false

const withoutReplaced = (files: ReadonlyArray<SearchFile>, replaced: SearchState['replaced']) =>
  files.filter((file) => replaced[file.path] !== file.version)

const flush = () => {
  flushFrame = 0
  const batch = incoming
  incoming = []
  if (batch.length === 0 && !isStale) return
  const isFirst = isStale
  isStale = false
  useSearch.setState((state) => {
    const files = withoutReplaced(batch, state.replaced)
    return { files: isFirst ? files : [...state.files, ...files] }
  })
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
  if (searchedRoot !== null) {
    backendOf(searchedRoot)
      .cancel(searchId)
      .catch((error: unknown) => console.error('Search cancel failed', error))
  }
  dropIncoming()
  useSearch.setState({ status: 'idle', searchedKey: null, searchId: ++nextSearchId })
}

export const startSearch = async (root: string) => {
  cancelSearch()
  dropIncoming()
  pendingPaths.clear()
  const state = useSearch.getState()
  const key = searchKey(root, state)
  // Another replacement or option for the same words keeps what was unticked; other words start over.
  const isSameText = searchedRoot === root && searchedText === state.query
  const kept = isSameText ? { ticks: state.ticks } : { ticks: {}, collapsed: new Set<string>() }
  const blank = { searchedKey: key, limited: false, leftOut: [], problem: null, error: null, replaced: {}, ...kept }
  searchedRoot = root
  searchedText = state.query
  if (!state.query) {
    isStale = false
    useSearch.setState({ ...blank, status: 'idle', files: [] })
    return
  }
  const id = ++nextSearchId
  isStale = true
  useSearch.setState({ ...blank, searchId: id, status: 'searching' })
  const isCurrent = () => useSearch.getState().searchId === id
  try {
    const outcome = await backendOf(root).search(id, root, queryOf(state), textsOf(unsavedTexts()), (file) => {
      if (!isCurrent()) return
      incoming.push(file)
      if (flushFrame === 0) flushFrame = requestAnimationFrame(flush)
    })
    if (!isCurrent()) return
    if (outcome.type === 'problem') {
      dropIncoming()
      const { problem } = outcome
      // The search itself is fine when only the replacement names a wrong group, so what it found stays.
      const files = problem.type === 'unknownGroup' ? useSearch.getState().files : []
      useSearch.setState({ status: 'error', problem, files })
      return
    }
    cancelAnimationFrame(flushFrame)
    flush()
    const { cancelled, limited, leftOut } = outcome.summary
    useSearch.setState({ status: cancelled ? 'idle' : 'done', limited, leftOut })
    void refreshFiles(root)
  } catch (error) {
    if (!isCurrent()) return
    useSearch.setState({ status: 'error', error: errorText(error), files: [] })
  }
}

// Looks again at files that changed, and leaves the rest of the list, its ticks and the scroll as they are.
const refreshFiles = async (root: string) => {
  const state = useSearch.getState()
  if (pendingPaths.size === 0 || isRefreshing || state.writing !== null) return
  if (state.status !== 'done' || state.searchedKey !== searchKey(root, state)) return
  const paths = [...pendingPaths]
  pendingPaths.clear()
  if (paths.length > MAX_REFRESHED_FILES || paths.includes(root)) {
    await startSearch(root)
    return
  }
  isRefreshing = true
  const query = queryOf(state)
  const openFiles = query.openFiles?.filter((path) => paths.includes(path)) ?? null
  const found: Array<SearchFile> = []
  try {
    const outcome = await backendOf(root).search(
      ++nextSearchId,
      root,
      { ...query, openFiles, changedFiles: paths },
      textsOf(unsavedTexts()),
      (file) => found.push(file)
    )
    const now = useSearch.getState()
    const isSame = now.searchId === state.searchId && now.searchedKey === state.searchedKey
    if (outcome.type === 'problem' || outcome.summary.cancelled || !isSame) return
    useSearch.setState({ files: withRefreshed(now.files, paths, withoutReplaced(found, now.replaced)) })
  } catch (error) {
    console.error('Could not look at the changed files again', error)
  } finally {
    isRefreshing = false
    if (pendingPaths.size > 0) void refreshFiles(root)
  }
}

export const watchResults = (root: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const note = (paths: ReadonlyArray<string>) => {
    const inside = paths.filter((path) => isInside(root, path) && !path.startsWith(`${root}/.git/`))
    if (inside.length === 0) return
    for (const path of inside) pendingPaths.add(path)
    clearTimeout(timer)
    timer = setTimeout(() => void refreshFiles(root), REFRESH_DEBOUNCE_MS)
  }
  const stopFiles = onFilesChanged(note)
  const stopTexts = onTextChanged((path) => note([path]))
  return () => {
    clearTimeout(timer)
    pendingPaths.clear()
    stopTexts()
    void stopFiles.then((stop) => stop())
  }
}

export const rememberSearch = (root: string) => {
  const { query, replacement, showReplace, showFilters, include, exclude, remember } = useSearch.getState()
  remember(root, {
    query,
    ...(showReplace && { replacement }),
    ...(showFilters && { include, exclude })
  })
}

export const openMatch = (root: string, path: string, match: SearchMatch) => {
  rememberSearch(root)
  revealInFile(path, { line: match.line, column: match.column, length: match.length })
}

export const problemText = (problem: SearchProblem) => {
  switch (problem.type) {
    case 'pattern': {
      const { message } = problem
      return t`Invalid regular expression: ${message}`
    }
    case 'unknownGroup': {
      const { group, groups } = problem
      const has = plural(groups, { 0: 'it has no groups', one: 'it has # group', other: 'it has # groups' })
      return t`The search has no group ${group}: ${has}. Write $$ for a dollar sign.`
    }
    case 'glob': {
      const { glob, message } = problem
      return t`${glob} is not a valid pattern: ${message}`
    }
  }
}

const applyOpenEdits = (open: ReadonlyArray<OpenEdits>, unsaved: ReadonlyArray<UnsavedText>) =>
  open
    .filter(({ path, edits }) => {
      const target = unsaved.find((text) => text.path === path)
      return !target || !editUnsavedText(target, edits)
    })
    .map(({ path }): LeftFile => ({ path, reason: { type: 'changed' } }))

export const loadRecent = async (root: string) => {
  try {
    const recent = await backendOf(root).recent(root)
    useSearch.setState({ recent })
  } catch (error) {
    console.error('Could not read the last replacements', error)
  }
}

const isWhole = (pick: ReplacePick) => pick.only === undefined && (pick.skip?.length ?? 0) === 0

export const replaceIn = async (root: string, picks: Array<ReplacePick>) => {
  const state = useSearch.getState()
  if (state.writing !== null || picks.length === 0) return
  const unsaved = unsavedTexts()
  const id = ++nextSearchId
  rememberSearch(root)
  useSearch.setState({ plan: null, report: null, writing: { done: 0, total: picks.length }, searchId: id })
  try {
    const outcome = await backendOf(root).replace(id, root, findQueryOf(state), picks, textsOf(unsaved), (done) => {
      const { writing } = useSearch.getState()
      if (writing && done > writing.done) useSearch.setState({ writing: { ...writing, done } })
    })
    if (outcome.type === 'problem') {
      useSearch.setState({ writing: null, problem: outcome.problem })
      return
    }
    const missed = applyOpenEdits(outcome.report.open, unsaved)
    const report = { ...outcome.report, left: [...outcome.report.left, ...missed] }
    const open = report.open.filter(({ path }) => !missed.some((file) => file.path === path))
    const changed = [...report.written.map((file) => file.path), ...open.map((file) => file.path)]
    const matches =
      report.written.reduce((total, file) => total + file.changes, 0) +
      open.reduce((total, file) => total + file.edits.length, 0)
    const whole = new Set(picks.filter(isWhole).map((pick) => pick.path))
    const done = new Set(changed.filter((path) => whole.has(path)))
    useSearch.setState((now) => ({
      writing: null,
      report: { kind: 'replaced', report: { ...report, open }, matches, files: changed.length },
      files: now.files.filter((file) => !done.has(file.path)),
      replaced: {
        ...now.replaced,
        ...Object.fromEntries(
          report.written.filter(({ path }) => whole.has(path)).map((file) => [file.path, file.version])
        )
      }
    }))
    syncOpenBuffers()
    for (const path of [...changed, ...report.left.map((file) => file.path)]) pendingPaths.add(path)
    for (const { path } of open) if (done.has(path)) pendingPaths.delete(path)
    await Promise.all([refreshFiles(root), loadRecent(root)])
  } catch (error) {
    useSearch.setState({ writing: null })
    toast.error(errorText(error))
  }
}

export const stopReplacing = (root: string) => {
  const { writing, searchId } = useSearch.getState()
  if (writing) void backendOf(root).cancel(searchId)
}

const countAll = async (root: string, state: SearchState) => {
  const files: Array<SearchFile> = []
  const outcome = await backendOf(root).search(
    ++nextSearchId,
    root,
    { ...queryOf(state), countOnly: true },
    textsOf(unsavedTexts()),
    (file) => files.push(file)
  )
  return outcome.type === 'done' && !outcome.summary.cancelled ? files : null
}

export const matchesIn = (files: ReadonlyArray<SearchFile>, ticks: Ticks) =>
  files.reduce((total, file) => total + tickedIn(file, ticks), 0)

// A list that was cut short is searched to its end first, so the question names every match that will change.
export const askToReplaceAll = async (root: string) => {
  const state = useSearch.getState()
  if (state.status !== 'done' || state.writing !== null || state.isCounting) return
  const key = state.searchedKey
  let { files } = state
  if (state.limited) {
    useSearch.setState({ isCounting: true })
    try {
      const all = await countAll(root, state)
      if (all === null || useSearch.getState().searchedKey !== key) return
      files = all
    } catch (error) {
      toast.error(errorText(error))
      return
    } finally {
      useSearch.setState({ isCounting: false })
    }
  }
  const { ticks } = useSearch.getState()
  const picks = picksOf(files, ticks)
  const picked = new Set(picks.map((pick) => pick.path))
  const unsaved = new Set(unsavedTexts().map((text) => text.path))
  useSearch.setState({
    plan: {
      picks,
      matches: matchesIn(files, ticks),
      unsaved: picks.filter((pick) => unsaved.has(pick.path)).length,
      unticked: files.filter((file) => !file.locked && !picked.has(file.path)),
      locked: files.filter((file) => file.locked)
    }
  })
}

export const undoReplacement = async (root: string, id: string) => {
  const unsaved = unsavedTexts()
  try {
    const result = await backendOf(root).undo(root, id, textsOf(unsaved))
    const missed = applyOpenEdits(result.open, unsaved)
    const report = { ...result, left: [...result.left, ...missed] }
    const files = report.restored.length + report.open.length - missed.length
    useSearch.setState({ report: { kind: 'undone', report, files }, replaced: {} })
    syncOpenBuffers()
    for (const path of [...report.restored, ...report.open.map((file) => file.path)]) pendingPaths.add(path)
    await Promise.all([refreshFiles(root), loadRecent(root)])
  } catch (error) {
    toast.error(errorText(error))
    await loadRecent(root)
  }
}

// Only what the list shows now is replaced again: a file that changed was searched again and shows its new matches.
export const retryPicks = (left: ReadonlyArray<LeftFile>, files: ReadonlyArray<SearchFile>, ticks: Ticks) => {
  const paths = new Set(left.map((file) => file.path))
  return picksOf(
    files.filter((file) => paths.has(file.path)),
    ticks
  )
}

export const recentLabel = ({ label, files }: RecentEdit) => {
  const { from, to } = label
  const count = plural(files, { one: '# file', other: '# files' })
  return to === '' ? t`“${from}” removed in ${count}` : t`“${from}” to “${to}” in ${count}`
}

export const loadPreview = (root: string, path: string) => {
  const state = useSearch.getState()
  const file = state.files.find((candidate) => candidate.path === path)
  if (!file) return null
  const [pick] = picksOf([{ ...file, locked: undefined }], state.ticks)
  const unsaved = textsOf(unsavedTexts().filter((text) => text.path === path))
  // Nothing ticked still shows what would change, so the diff can be looked at before deciding.
  return backendOf(root).preview(root, findQueryOf(state), pick ?? { path, version: file.version }, unsaved)
}

export const sendToThread = ({ root, project }: ActiveLocation) => {
  const worktree = useWorkspace.getState().threads.find((thread) => thread.worktree?.path === root)?.worktree
  rememberSearch(root)
  const search = useSearch.getState()
  useNewThread
    .getState()
    .open(
      project?.id ?? NO_PROJECT,
      buildAsk(root, { ...search, files: sortedFiles(search.files) }),
      worktree?.path ? { kind: 'existing', worktree: { ...worktree, path: worktree.path } } : null
    )
}

export const relativeFolder = (root: string, path: string) => {
  const relative = isInside(root, path) ? relativeTo(root, path) : path
  return relative.slice(0, Math.max(relative.lastIndexOf('/'), 0))
}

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
    title: msg`Search in files`,
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyF'),
    when: 'always',
    run: ({ target }) => {
      useSearch.getState().requestFocus(editorSelection(target))
      useLayout.getState().showRightSidebar('search')
    }
  },
  {
    id: 'view.replace',
    title: msg`Replace in files`,
    category: 'View',
    defaultKeys: keys('Shift+Meta+KeyH'),
    when: 'always',
    run: ({ target }) => {
      const prefill = editorSelection(target)
      const { query } = useSearch.getState()
      useSearch.getState().setShowReplace(true)
      useSearch.getState().requestFocus(prefill, prefill !== null || query !== '' ? 'replacement' : 'query')
      useLayout.getState().showRightSidebar('search')
    }
  }
])
