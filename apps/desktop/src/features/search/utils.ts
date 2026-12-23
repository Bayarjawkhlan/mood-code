import { EditorView } from '@codemirror/view'
import { msg, plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { editUnsavedText, onTextChanged, revealInFile, syncOpenBuffers, unsavedTexts } from '@/features/editor/buffers'
import type { UnsavedText } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { tabsUnder } from '@/features/editor/tabs'
import { onFilesChanged } from '@/features/environments/utils'
import { followMoves } from '@/features/files/moves'
import { isInside, movedPath, relativeTo } from '@/features/files/paths'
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
  SearchQuery,
  UndoReport
} from '@/lib/ipc'
import { backendOf } from './backend'
import { previewChange } from './changes'
import { MAX_REFRESHED_FILES, REFRESH_DEBOUNCE_MS } from './constants'
import { buildAsk } from './prompt'
import { picksOf, sortedFiles, splitGlobs, tickedIn, withRefreshed } from './results'
import { useSearch } from './store'
import type { ListedSearch, ReplacedReport, Ticks } from './types'

type SearchState = ReturnType<typeof useSearch.getState>

const openPaths = (root: string) => {
  const paths = useEditor.getState().groups.flatMap((group) => group.tabs.map((tab) => tab.path))
  return [...new Set(paths)].filter((path) => isInside(root, path))
}

// The search may run on another computer, so text of any other project never goes along.
export const unsavedIn = (root: string) => unsavedTexts().filter(({ path }) => isInside(root, path))

const findQueryOf = ({ query, replacement, options, showReplace }: SearchState): FindQuery => ({
  pattern: query,
  ...options,
  preserveCase: showReplace && options.preserveCase,
  replacement: showReplace ? replacement : null
})

const queryOf = (root: string, state: SearchState): SearchQuery => ({
  ...findQueryOf(state),
  include: state.showFilters ? splitGlobs(state.include) : [],
  exclude: state.showFilters ? splitGlobs(state.exclude) : [],
  ignoredFiles: state.showFilters && state.ignoredFiles,
  openFiles: state.showFilters && state.openOnly ? openPaths(root) : null,
  changedFiles: null,
  countOnly: false
})

export const searchKey = (root: string, state: SearchState) => JSON.stringify([root, queryOf(root, state)])

const findIn = ({ pattern, matchCase, wholeWord, isRegex, preserveCase, replacement }: SearchQuery): FindQuery => ({
  pattern,
  matchCase,
  wholeWord,
  isRegex,
  preserveCase,
  replacement
})

const isSameFind = (a: FindQuery, b: FindQuery) => JSON.stringify(a) === JSON.stringify(b)

// The list may be replaced only while the fields still say what it was searched with.
export const replaceable = (root: string, state: SearchState) => {
  const { listed, writing, isCounting } = state
  if (listed === null || writing !== null || isCounting || listed.query.replacement === null) return null
  return listed.key === searchKey(root, state) ? listed : null
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const textsOf = (unsaved: ReadonlyArray<UnsavedText>) => unsaved.map(({ path, text }) => ({ path, text }))

// Two windows of this Mac may ask the same other computer, which tells their requests apart by these.
let nextSearchId = Math.floor(Math.random() * 2 ** 30)
let searchedRoot: string | null = null
let searchedText = ''
// Ticks are kept by the place of a match in its file, so they hold only while the same matches are found.
let tickedKey = ''
let incoming: Array<SearchFile> = []
let flushFrame = 0
// The files on screen belong to the search before until the new one has something to show, so the list never blinks.
let isStale = false

const pendingPaths = new Set<string>()
let isRefreshing = false
let isUndoing = false

const note = (root: string, paths: ReadonlyArray<string>) => {
  if (root === searchedRoot) for (const path of paths) pendingPaths.add(path)
}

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
  useSearch.setState({ status: 'idle', searchedKey: null, listed: null, searchId: ++nextSearchId })
}

export const startSearch = async (root: string, replaced: SearchState['replaced'] = {}) => {
  cancelSearch()
  dropIncoming()
  pendingPaths.clear()
  const state = useSearch.getState()
  const query = queryOf(root, state)
  const key = searchKey(root, state)
  const matchKey = JSON.stringify([root, query.pattern, query.matchCase, query.wholeWord, query.isRegex])
  const isSameText = searchedRoot === root && searchedText === state.query
  const blank = {
    searchedKey: key,
    listed: null,
    plan: null,
    limited: false,
    leftOut: [],
    problem: null,
    error: null,
    replaced,
    ...(matchKey !== tickedKey && { ticks: {} }),
    ...(!isSameText && { collapsed: new Set<string>() })
  }
  tickedKey = matchKey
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
    const outcome = await backendOf(root).search('list', id, root, query, textsOf(unsavedIn(root)), (file) => {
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
    useSearch.setState({
      status: cancelled ? 'idle' : 'done',
      listed: cancelled ? null : { root, key, query },
      limited,
      leftOut
    })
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
  const { listed } = state
  if (listed === null || listed.key !== searchKey(root, state)) return
  const paths = [...pendingPaths]
  pendingPaths.clear()
  if (paths.length > MAX_REFRESHED_FILES || paths.includes(root)) {
    await startSearch(root, state.replaced)
    return
  }
  isRefreshing = true
  const { query } = listed
  const openFiles = query.openFiles?.filter((path) => paths.includes(path)) ?? null
  const found: Array<SearchFile> = []
  try {
    const outcome = await backendOf(root).search(
      'refresh',
      ++nextSearchId,
      root,
      { ...query, openFiles, changedFiles: paths },
      textsOf(unsavedIn(root)),
      (file) => found.push(file)
    )
    const now = useSearch.getState()
    if (outcome.type === 'problem' || outcome.summary.cancelled || now.listed !== listed) return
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
  let isOver = false
  const look = (paths: ReadonlyArray<string>) => {
    if (isOver) return
    const inside = paths.filter((path) => isInside(root, path) && !path.startsWith(`${root}/.git/`))
    if (inside.length === 0) return
    note(root, inside)
    clearTimeout(timer)
    timer = setTimeout(() => void refreshFiles(root), REFRESH_DEBOUNCE_MS)
  }
  const stopFiles = onFilesChanged(look)
  const stopTexts = onTextChanged((path) => look([path]))
  return () => {
    isOver = true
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

export const revealMatch = (path: string, { line, column, length }: SearchMatch, isPreview: boolean) =>
  revealInFile(path, { line, column, length }, { isPreview })

export const openMatch = (root: string, path: string, match: SearchMatch, isPreview: boolean) => {
  rememberSearch(root)
  revealMatch(path, match, isPreview)
}

export const applyOpenEdits = (open: ReadonlyArray<OpenEdits>, unsaved: ReadonlyArray<UnsavedText>) =>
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

export const forget = async (root: string, id: string | null, paths: Array<string>) => {
  if (id === null || paths.length === 0) return
  await backendOf(root)
    .forget(root, id, paths)
    .catch((error: unknown) => console.error('Could not tidy the record of a replacement', error))
}

const isWhole = (pick: ReplacePick) => pick.only === undefined && (pick.skip?.length ?? 0) === 0

export const refreshAfter = async (root: string, paths: ReadonlyArray<string>) => {
  syncOpenBuffers()
  note(root, paths)
  await Promise.all([refreshFiles(root), loadRecent(root)])
}

const write = async (listed: ListedSearch, picks: Array<ReplacePick>, first?: ReplacedReport) => {
  if (picks.length === 0 || isUndoing) return
  const { root } = listed
  const find = findIn(listed.query)
  const unsaved = unsavedIn(root)
  const id = ++nextSearchId
  rememberSearch(root)
  useSearch.setState({ plan: null, report: null, writing: { id, root, done: 0, total: picks.length } })
  try {
    const outcome = await backendOf(root).replace(id, root, find, picks, textsOf(unsaved), (done) => {
      const { writing } = useSearch.getState()
      if (writing && done > writing.done) useSearch.setState({ writing: { ...writing, done } })
    })
    if (outcome.type === 'problem') {
      useSearch.setState({ writing: null, problem: outcome.problem })
      return
    }
    const missed = applyOpenEdits(outcome.report.open, unsaved)
    const refused = missed.map((file) => file.path)
    await forget(root, outcome.report.id, refused)
    const open = outcome.report.open.filter(({ path }) => !refused.includes(path))
    const report = { ...outcome.report, open, left: [...outcome.report.left, ...missed] }
    const changed = [...report.written.map((file) => file.path), ...open.map((file) => file.path)]
    const matches =
      report.written.reduce((total, file) => total + file.changes, 0) +
      open.reduce((total, file) => total + file.edits.length, 0)
    const whole = new Set(picks.filter(isWhole).map((pick) => pick.path))
    const done = new Set(changed.filter((path) => whole.has(path)))
    const written = report.written.filter(({ path }) => whole.has(path)).map((file) => [file.path, file.version])
    useSearch.setState((now) => ({
      writing: null,
      report: {
        kind: 'replaced',
        root,
        find,
        report,
        matches: matches + (first?.matches ?? 0),
        files: changed.length + (first?.files ?? 0),
        undoIds: [...(report.id === null ? [] : [report.id]), ...(first?.undoIds ?? [])]
      },
      // Another search may be on the list by now, and what this one wrote says nothing about it.
      ...(now.listed === listed && {
        files: now.files.filter((file) => !done.has(file.path)),
        replaced: { ...now.replaced, ...Object.fromEntries(written) }
      })
    }))
    const { listed: now, limited, replaced } = useSearch.getState()
    // The list held only a part, so the rest takes its place.
    if (now === listed && limited) void startSearch(root, replaced)
    for (const { path } of open) if (done.has(path)) pendingPaths.delete(path)
    const again = [...changed.filter((path) => !open.some((file) => file.path === path) || !done.has(path))]
    await refreshAfter(root, [...again, ...report.left.map((file) => file.path)])
  } catch (error) {
    // Another computer may have gone on writing after the answer was lost, so look at what is there now.
    useSearch.setState({ writing: null })
    toast.error(errorText(error))
    await refreshAfter(
      root,
      picks.map((pick) => pick.path)
    )
  }
}

// Rows may be drawn a moment after the list has changed, so files are taken only when they are still on it.
const listedWith = (root: string, files: ReadonlyArray<SearchFile>) => {
  const state = useSearch.getState()
  const shown = new Set(state.files)
  return files.every((file) => shown.has(file)) ? replaceable(root, state) : null
}

export const replaceFiles = async (root: string, files: ReadonlyArray<SearchFile>) => {
  const listed = listedWith(root, files)
  if (listed) await write(listed, picksOf(files, useSearch.getState().ticks))
}

export const replaceMatch = async (root: string, file: SearchFile, index: number) => {
  const listed = listedWith(root, [file])
  if (listed) await write(listed, [{ path: file.path, version: file.version, only: [index] }])
}

export const replacePlanned = async (root: string) => {
  const state = useSearch.getState()
  const { plan } = state
  useSearch.setState({ plan: null })
  if (plan && replaceable(root, state) === plan.listed) await write(plan.listed, plan.picks)
}

// Only what the list shows now is replaced again: a file that changed was searched again and shows its new matches.
export const retryPicks = (root: string, state: SearchState): Array<ReplacePick> => {
  const { report, files, ticks } = state
  const listed = replaceable(root, state)
  if (report?.kind !== 'replaced' || report.root !== root || !listed) return []
  if (!isSameFind(report.find, findIn(listed.query))) return []
  const paths = new Set(report.report.left.map((file) => file.path))
  return picksOf(
    files.filter((file) => paths.has(file.path)),
    ticks
  )
}

export const retryRest = async (root: string) => {
  const state = useSearch.getState()
  const listed = replaceable(root, state)
  if (listed && state.report?.kind === 'replaced') await write(listed, retryPicks(root, state), state.report)
}

export const stopReplacing = () => {
  const { writing } = useSearch.getState()
  if (writing) void backendOf(writing.root).cancelReplace(writing.id)
}

const countAll = async ({ root, query }: ListedSearch) => {
  const files: Array<SearchFile> = []
  const outcome = await backendOf(root).search(
    'count',
    ++nextSearchId,
    root,
    { ...query, countOnly: true },
    textsOf(unsavedIn(root)),
    (file) => files.push(file)
  )
  if (outcome.type === 'problem' || outcome.summary.cancelled) return null
  const { leftOut, limited } = outcome.summary
  return { files, leftOut, isPartial: limited }
}

export const matchesIn = (files: ReadonlyArray<SearchFile>, ticks: Ticks) =>
  files.reduce((total, file) => total + tickedIn(file, ticks), 0)

// A list that was cut short is searched to its end first, so the question names every match that will change.
export const askToReplaceAll = async (root: string) => {
  const state = useSearch.getState()
  const listed = replaceable(root, state)
  if (!listed) return
  let { files, leftOut } = state
  let isPartial = false
  if (state.limited) {
    useSearch.setState({ isCounting: true })
    let counted: Awaited<ReturnType<typeof countAll>> = null
    try {
      counted = await countAll(listed)
      if (!counted) toast.error(t`The rest of the matches could not be counted, so nothing was replaced. Try again.`)
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      useSearch.setState({ isCounting: false })
    }
    const now = useSearch.getState()
    if (!counted || replaceable(root, now) !== listed) return
    files = withoutReplaced(counted.files, now.replaced)
    ;({ leftOut, isPartial } = counted)
  }
  const { ticks } = useSearch.getState()
  const picks = picksOf(files, ticks)
  const picked = new Set(picks.map((pick) => pick.path))
  const unsaved = new Set(unsavedIn(root).map((text) => text.path))
  useSearch.setState({
    plan: {
      listed,
      picks,
      matches: matchesIn(files, ticks),
      unsaved: picks.filter((pick) => unsaved.has(pick.path)).length,
      unticked: files.filter((file) => !file.locked && !picked.has(file.path)),
      locked: files.filter((file) => file.locked),
      leftOut,
      isPartial
    }
  })
}

// A file that is gone again keeps its tab while there is text in it that is saved nowhere.
const isClean = ({ tabId }: { tabId: string }) => useEditor.getState().dirty[tabId] !== true

const undoOne = async (root: string, id: string) => {
  const sent = unsavedIn(root)
  const result = await backendOf(root).undo(root, id, textsOf(sent))
  const moves = result.moved ?? []
  followMoves(moves)
  if (result.deleted?.length)
    useEditor.getState().removeTabs(tabsUnder(useEditor.getState().groups, result.deleted).filter(isClean))
  // A file that moved back has another tab now; the edits are still for the text that was sent.
  const texts = new Map(sent.map(({ path, text }) => [movedPath(path, moves), text]))
  const unsaved = unsavedIn(root).map((now) => ({ ...now, text: texts.get(now.path) ?? now.text }))
  const missed = applyOpenEdits(result.open, unsaved)
  const refused = missed.map((file) => file.path)
  const open = result.open.filter(({ path }) => !refused.includes(path))
  await forget(
    root,
    id,
    open.map((file) => file.path)
  )
  return { ...result, open, left: [...result.left, ...missed] }
}

// Newest first, since an older replacement can be taken back only from the text it left.
export const undoReplacements = async (root: string, ids: ReadonlyArray<string>) => {
  if (isUndoing || useSearch.getState().writing !== null) return
  isUndoing = true
  const total: UndoReport = { restored: [], open: [], left: [] }
  try {
    for (const id of ids) {
      const { restored, open, left } = await undoOne(root, id)
      total.restored.push(...restored)
      total.open.push(...open)
      total.left.push(...left)
    }
  } catch (error) {
    toast.error(errorText(error))
    // Which files the lost answer named is not known, so the whole list is looked at again.
    if (root === searchedRoot) note(root, [root])
  } finally {
    isUndoing = false
  }
  const back = [...new Set([...total.restored, ...total.open.map((file) => file.path)])]
  if (back.length > 0 || total.left.length > 0) {
    const report = {
      ...total,
      left: total.left.filter((file, at, all) => all.findIndex((x) => x.path === file.path) === at)
    }
    useSearch.setState({ report: { kind: 'undone', root, report, files: back.length } })
  }
  if (root === searchedRoot) useSearch.setState({ replaced: {} })
  await refreshAfter(root, back)
}

export const recentLabel = ({ label, files }: RecentEdit) => {
  const { kind, from, to } = label
  const count = plural(files, { one: '# file', other: '# files' })
  if (kind === 'rename') return t`“${from}” renamed to “${to}” in ${count}`
  if (kind === 'fix') return t`${from} in ${count}`
  return to === '' ? t`“${from}” removed in ${count}` : t`“${from}” to “${to}” in ${count}`
}

export const loadPreview = (root: string, path: string) => {
  const state = useSearch.getState()
  if (state.changes) return previewChange(state.changes, path)
  const file = state.files.find((candidate) => candidate.path === path)
  if (!file || state.listed === null) return null
  const [pick] = picksOf([{ ...file, locked: undefined }], state.ticks)
  const unsaved = textsOf(unsavedIn(root).filter((text) => text.path === path))
  // Nothing ticked still shows what would change, so the diff can be looked at before deciding.
  return backendOf(root).preview(root, findIn(state.listed.query), pick ?? { path, version: file.version }, unsaved)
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
