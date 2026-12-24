import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FindQuery, OpenText, ReplacePick, SearchFile, SearchQuery } from '@/lib/ipc'
import type { SearchLane } from './types'

type Search = {
  lane: SearchLane
  root: string
  query: SearchQuery
  texts: Array<OpenText>
  give: (files: Array<SearchFile>, limited?: boolean) => Promise<void>
  stop: () => void
}

const searches: Array<Search> = []
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const cancel = vi.fn(() => Promise.resolve())
const cancelReplace = vi.fn(() => Promise.resolve())
const undo = vi.fn((_root: string, id: string) => Promise.resolve({ restored: [`/p/${id}`], open: [], left: [] }))
const recent = vi.fn(() => Promise.resolve([]))
const replace = vi.fn(
  (_id: number, _root: string, _query: FindQuery, _picks: Array<ReplacePick>, _texts: Array<OpenText>) =>
    Promise.resolve<unknown>({ type: 'done', report: { id: 'e1', written: [], open: [], left: [] } })
)

vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0))
vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
vi.mock('./backend', () => ({
  backendOf: () => ({
    search: (
      lane: SearchLane,
      _id: number,
      root: string,
      query: SearchQuery,
      texts: Array<OpenText>,
      onFile: (file: SearchFile) => void
    ) =>
      new Promise((resolve) => {
        const give = async (files: Array<SearchFile>, limited = false) => {
          files.forEach(onFile)
          resolve({
            type: 'done',
            summary: { files: files.length, matches: 0, limited, cancelled: false, leftOut: [] }
          })
          await settle()
          await settle()
        }
        const stop = () =>
          resolve({ type: 'done', summary: { files: 0, matches: 0, limited: false, cancelled: true, leftOut: [] } })
        searches.push({ lane, root, query, texts, give, stop })
      }),
    cancel,
    cancelReplace,
    replace,
    undo,
    recent,
    forget: () => Promise.resolve()
  })
}))
const unsaved: Array<{ tabId: string; path: string; text: string }> = []
vi.mock('@/features/editor/buffers', () => ({
  editUnsavedText: () => true,
  onTextChanged: () => () => {},
  revealInFile: () => {},
  syncOpenBuffers: () => {},
  unsavedTexts: () => unsaved
}))
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: toastError } }))

const { useSearch } = await import('./store')
const { useEditor } = await import('@/features/editor/store')
const {
  askToReplaceAll,
  replaceFiles,
  replaceMatch,
  replacePlanned,
  retryPicks,
  retryRest,
  startSearch,
  stopReplacing,
  undoReplacements
} = await import('./utils')
const { tickedIn, withMatchTicked } = await import('./results')

const ROOT = '/p'
const file = (name: string, count = 1, version = 'v1'): SearchFile => ({
  path: `${ROOT}/${name}`,
  version,
  count,
  matches: Array.from({ length: count }, (_, at) => ({
    line: at + 1,
    column: 0,
    length: 1,
    before: '',
    text: 'x',
    after: ''
  }))
})
const state = () => useSearch.getState()
const listed = () => state().files
const last = (lane: SearchLane) => {
  const found = searches.findLast((search) => search.lane === lane)
  if (!found) throw new Error(`no ${lane} search`)
  return found
}
const search = async (files: Array<SearchFile>, limited = false) => {
  void startSearch(ROOT)
  await last('list').give(files, limited)
}
const first = () => {
  const [found] = listed()
  if (!found) throw new Error('empty list')
  return found
}
const sent = () => replace.mock.lastCall

beforeEach(async () => {
  useSearch.setState({ query: '' })
  await startSearch(ROOT)
  searches.length = 0
  unsaved.length = 0
  vi.clearAllMocks()
  useSearch.setState({
    ...{ query: 'foo', replacement: 'bar', showReplace: true, showFilters: false, include: '', exclude: '' },
    options: { matchCase: false, wholeWord: false, isRegex: false, preserveCase: false },
    ...{ ticks: {}, report: null, plan: null, writing: null, isCounting: false, openOnly: false }
  })
})

describe('a running replacement', () => {
  it('goes on when a new search starts, and only its own Stop reaches it', async () => {
    await search([file('a')])
    let finish: (outcome: unknown) => void = () => {}
    replace.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const running = replaceFiles(ROOT, listed())
    useSearch.setState({ query: 'other' })
    void startSearch(ROOT)
    void startSearch(ROOT)
    expect(cancelReplace).not.toHaveBeenCalled()
    expect(state().writing).not.toBeNull()
    stopReplacing()
    expect(cancelReplace).toHaveBeenCalledWith(sent()?.[0])
    finish({ type: 'done', report: { id: null, written: [], open: [], left: [] } })
    await running
    await last('list').give([file('b')])
    expect(state().status).toBe('done')
    expect(listed().map(({ path }) => path)).toEqual(['/p/b'])
  })
})

describe('what is written', () => {
  it('is never taken from rows of an earlier search', async () => {
    await search([file('a')])
    const old = first()
    useSearch.setState({ replacement: 'never shown' })
    await replaceFiles(ROOT, [old])
    void startSearch(ROOT)
    await replaceMatch(ROOT, old, 0)
    await last('list').give([file('a')])
    await replaceMatch(ROOT, old, 0)
    expect(replace).not.toHaveBeenCalled()
    await replaceMatch(ROOT, first(), 0)
    expect(sent()?.[2]).toMatchObject({ pattern: 'foo', replacement: 'never shown' })
  })

  it('is not the plan of a search that is over', async () => {
    await search([file('a')])
    await askToReplaceAll(ROOT)
    useSearch.setState({ query: 'food' })
    await replacePlanned(ROOT)
    expect(replace).not.toHaveBeenCalled()
    void startSearch(ROOT)
    await askToReplaceAll(ROOT)
    expect(state().plan).toBeNull()
  })

  it('is tried again only with the pattern it was first tried with', async () => {
    await search([file('a'), file('b')])
    const left = [{ path: '/p/b', reason: { type: 'changed' } }]
    const written = [{ path: '/p/a', version: 'v2', changes: 1 }]
    replace.mockResolvedValueOnce({ type: 'done', report: { id: 'e1', written, open: [], left } })
    void replaceFiles(ROOT, listed())
    await settle()
    await last('refresh').give([file('b', 1, 'v2')])
    expect(retryPicks(ROOT, state())).toHaveLength(1)

    useSearch.setState({ query: 'other' })
    await search([file('b', 3, 'v2')])
    expect(retryPicks(ROOT, state())).toEqual([])
    await retryRest(ROOT)
    expect(replace).toHaveBeenCalledTimes(1)

    useSearch.setState({ query: 'foo' })
    await search([file('b', 1, 'v2')])
    replace.mockResolvedValueOnce({ type: 'done', report: { id: 'e2', written: [], open: [], left: [] } })
    void retryRest(ROOT)
    await settle()
    const { report } = state()
    if (report?.kind !== 'replaced') throw new Error('no report')
    void undoReplacements(ROOT, report.undoIds)
    await settle()
    await last('refresh').give([])
    expect(undo.mock.calls.map(([, id]) => id)).toEqual(['e2', 'e1'])
  })
})

describe('ticks', () => {
  it('start over when an option changes which matches there are, not when the replacement does', async () => {
    await search([file('a', 4)])
    useSearch.setState({ ticks: withMatchTicked(first(), 3, state().ticks, false) })
    useSearch.setState({ replacement: 'other' })
    await search([file('a', 4)])
    expect(tickedIn(first(), state().ticks)).toBe(3)
    useSearch.setState({ options: { ...state().options, matchCase: true } })
    await search([file('a', 2)])
    expect(tickedIn(first(), state().ticks)).toBe(2)
  })

  it('takes no tick on the old rows while a new search runs', async () => {
    await search([file('a', 4)])
    useSearch.setState({ options: { ...state().options, matchCase: true } })
    void startSearch(ROOT)
    state().setTicks(withMatchTicked(first(), 1, state().ticks, false))
    await last('list').give([file('a', 2)])
    expect(tickedIn(first(), state().ticks)).toBe(2)
    state().setTicks(withMatchTicked(first(), 1, state().ticks, false))
    expect(tickedIn(first(), state().ticks)).toBe(1)
  })
})

describe('what goes to the search', () => {
  it('is only the text and the tabs of its own project', async () => {
    unsaved.push({ tabId: '1', path: '/p/a', text: 'mine' }, { tabId: '2', path: '/other/.env', text: 'secret' })
    useEditor.getState().openFile('/p/a')
    useEditor.getState().openFile('/other/.env')
    useSearch.setState({ showFilters: true, openOnly: true })
    await search([file('a')])
    expect(last('list').texts).toEqual([{ path: '/p/a', text: 'mine' }])
    expect(last('list').query.openFiles).toEqual(['/p/a'])
    await replaceFiles(ROOT, listed())
    expect(sent()?.[4]).toEqual([{ path: '/p/a', text: 'mine' }])
  })
})

describe('a list that was cut short', () => {
  it('is counted without what was replaced already, and says when a part is missing', async () => {
    await search([file('a')], true)
    useSearch.setState({ replaced: { '/p/done': 'v2' } })
    const asking = askToReplaceAll(ROOT)
    await last('count').give([file('a'), file('done', 1, 'v2'), file('c')], true)
    await asking
    expect(state().plan).toMatchObject({ matches: 2, isPartial: true })
  })

  it('says so when it could not be counted', async () => {
    await search([file('a')], true)
    const asking = askToReplaceAll(ROOT)
    last('count').stop()
    await asking
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(state().plan).toBeNull()
  })
})

describe('an answer that never came', () => {
  it('looks at the files and at what can be undone again', async () => {
    await search([file('a')])
    replace.mockRejectedValueOnce(new Error('did not answer in time'))
    void replaceFiles(ROOT, listed())
    await settle()
    expect(toastError).toHaveBeenCalledWith('did not answer in time')
    expect(recent).toHaveBeenCalled()
    expect(last('refresh').query.changedFiles).toEqual(['/p/a'])
    await last('refresh').give([])
    expect(listed()).toEqual([])
  })
})
