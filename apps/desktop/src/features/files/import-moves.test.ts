import '@/lib/page-stub'
import { Text } from '@codemirror/state'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditReport, PreparedEdits, SearchFile, ipc } from '@/lib/ipc'

i18n.loadAndActivate({ locale: 'en', messages: {} })

const ROOT = '/shop'
const APP = '/shop/app.ts'
const GEN = '/shop/gen.ts'
const MOVE = { from: '/shop/utils.ts', to: '/shop/tools.ts', isDir: false }

let open = new Map<string, Text>()
let unsaved: Array<{ path: string; text: string }> = []
let answers: Array<Promise<unknown>> = []
let asked = 0
let marked: Record<string, Partial<SearchFile>> = {}
let report: Partial<EditReport> = {}
let refused: PreparedEdits['refused'] = []
let updateImportsOnMove = 'always'
const cancelled = vi.fn()
const undo = vi.fn(() => Promise.resolve())
const toast = {
  loading: vi.fn((_text: string, _options: { action: { onClick: () => void } }) => 'busy'),
  dismiss: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn()
}

const fileOf = (path: string): SearchFile => ({ path, version: 'v', count: 1, matches: [], ...marked[path] })

const editsPrepare = vi.fn((...[, steps]: Parameters<typeof ipc.editsPrepare>): Promise<PreparedEdits> => {
  const paths = steps.flatMap((step) => (step.type === 'edit' ? [step.path.replace('/real/', '/')] : []))
  return Promise.resolve({
    files: paths.map(fileOf),
    edits: paths.map((path) => ({ path, version: 'v', edits: [{ from: 0, to: 1, insert: 'x' }] })),
    ops: [{ type: 'move', from: MOVE.from, to: MOVE.to }],
    refused
  })
})
const editsApply = vi.fn((_root: string, _label: unknown, files: PreparedEdits['edits']) =>
  Promise.resolve({
    id: 'e1',
    written: files.map(({ path }) => ({ path, version: 'w', changes: 1 })),
    open: [],
    left: [],
    moved: [{ from: MOVE.from, to: MOVE.to }],
    created: [],
    deleted: [],
    ...report
  })
)

vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/ipc', () => ({ ipc: { editsPrepare, editsApply } }))
vi.mock('@/features/environments/mirror', () => ({ isRemotePath: () => false }))
vi.mock('@/features/workspace/project-root', () => ({ mainFolderOf: () => null, projectRootOf: () => ROOT }))
vi.mock('@/features/shell/store', () => ({ useLayout: { getState: () => ({ showRightSidebar: () => {} }) } }))
vi.mock('@/features/editor/store', () => ({ useEditor: { getState: () => ({ activePath: null, groups: [] }) } }))
vi.mock('@/features/settings/store', () => ({ useSettings: { getState: () => ({ updateImportsOnMove }) } }))
vi.mock('./moves', () => ({ followMoves: () => {} }))
vi.mock('@/features/editor/buffers', () => ({
  focusDoc: () => {},
  stateOfDoc: () => null,
  unsavedTexts: () => unsaved
}))
vi.mock('@/features/search/utils', () => ({
  undoReplacements: undo,
  applyOpenEdits: () => [],
  forget: () => Promise.resolve(),
  refreshAfter: () => Promise.resolve(),
  unsavedIn: () => []
}))
vi.mock('@/features/language-server/utils', () => ({
  isEnabled: () => true,
  isStarting: () => false,
  mayServe: () => false,
  openTexts: () => new Map(open),
  versionsAt: () => new Map(),
  serverErrorText: String,
  rootClients: () => [
    {
      server: 'ts',
      client: {
        sync: () => {},
        serverCapabilities: {
          workspace: { fileOperations: { willRename: { filters: [{ pattern: { glob: '**/*.ts' } }] } } }
        }
      }
    }
  ],
  cancellable: () => ({ promise: answers[asked++] ?? new Promise(() => {}), cancel: cancelled })
}))

const { moveWithImports, useImportQuestion } = await import('./import-moves')

const plain = vi.fn(() => Promise.resolve([{ from: MOVE.from, to: MOVE.to }]))
const move = async (moves: Parameters<typeof moveWithImports>[0]) => {
  const before = plain.mock.calls.length
  const done = await moveWithImports(moves, plain)
  if (done === null) return 'cancelled'
  return plain.mock.calls.length > before ? 'plain' : 'moved'
}

const editsOf = (...paths: Array<string>) => ({
  changes: Object.fromEntries(
    paths.map((path) => [
      `file://${path}`,
      [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: 'x' }]
    ])
  )
})
const type = (path: string) => open.set(path, Text.of(['new line', 'import']))
const later = () => {
  let answer: (value: unknown) => void = () => {}
  const promise = new Promise((resolve) => (answer = resolve))
  return { promise, answer }
}
const editedPaths = () => editsApply.mock.lastCall?.[2].map(({ path }) => path)
const textsOf = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map(([text]) => String(text))

describe('moving a file with its imports', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    open = new Map([[APP, Text.of(['import'])]])
    answers = []
    asked = 0
    marked = {}
    unsaved = []
    report = {}
    refused = []
    updateImportsOnMove = 'always'
  })
  afterEach(() => void vi.useRealTimers())

  it('moves and updates in one change', async () => {
    answers = [Promise.resolve(editsOf(APP))]
    expect(await move([MOVE])).toBe('moved')
    expect(editedPaths()).toEqual([APP])
    expect(textsOf(toast.success)).toEqual(['Imports updated in 1 file'])
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('asks again when the text changed under the server', async () => {
    const first = later()
    answers = [first.promise, Promise.resolve(editsOf(APP))]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    type(APP)
    first.answer(editsOf(APP))
    expect(await moving).toBe('moved')
    expect(asked).toBe(2)
    expect(editedPaths()).toEqual([APP])
  })

  it('leaves a file alone that keeps changing, and names it', async () => {
    const [first, second] = [later(), later()]
    answers = [first.promise, second.promise]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    type(APP)
    first.answer(editsOf(APP, GEN))
    await vi.advanceTimersByTimeAsync(10)
    type(APP)
    second.answer(editsOf(APP, GEN))
    expect(await moving).toBe('moved')
    expect(editedPaths()).toEqual([GEN])
    expect(textsOf(toast.warning)).toEqual(['The imports in app.ts were left alone.'])
  })

  it('goes on without the imports after Skip, and stops the server', async () => {
    const late = later()
    answers = [late.promise]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(1000)
    toast.loading.mock.lastCall?.[1].action.onClick()
    expect(await moving).toBe('plain')
    expect(cancelled).toHaveBeenCalled()
    late.answer(editsOf(APP))
    await vi.advanceTimersByTimeAsync(10)
    expect(editsPrepare).not.toHaveBeenCalled()
  })

  it('gives up on a server that never answers and says so', async () => {
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await moving).toBe('plain')
    expect(textsOf(toast.info)[0]).toContain('utils.ts')
    expect(toast.dismiss).toHaveBeenCalledWith('busy')
  })

  it.each([
    ['cancel', 'cancelled', 0],
    ['leave', 'plain', 0],
    ['update', 'moved', 1]
  ] as const)('does what the question is answered with: %s', async (answer, outcome, writes) => {
    updateImportsOnMove = 'ask'
    answers = [Promise.resolve(editsOf(APP))]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    expect(useImportQuestion.getState().question?.files).toEqual(['app.ts'])
    useImportQuestion.getState().question?.answer(answer)
    expect(await moving).toBe(outcome)
    expect(editsApply).toHaveBeenCalledTimes(writes)
  })

  it('neither lists nor counts a generated file, but names it', async () => {
    updateImportsOnMove = 'ask'
    marked = { [GEN]: { caution: 'generated' } }
    answers = [Promise.resolve(editsOf(APP, GEN))]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    expect(useImportQuestion.getState().question?.files).toEqual(['app.ts'])
    useImportQuestion.getState().question?.answer('update')
    expect(await moving).toBe('moved')
    expect(textsOf(toast.success)).toEqual(['Imports updated in 1 file'])
    expect(textsOf(toast.warning)).toEqual(['The imports in gen.ts were left alone.'])
  })

  it('asks nothing when only a generated file would change', async () => {
    updateImportsOnMove = 'ask'
    marked = { [GEN]: { caution: 'generated' } }
    answers = [Promise.resolve(editsOf(GEN))]
    expect(await move([MOVE])).toBe('plain')
    expect(textsOf(toast.warning)).toEqual(['The imports in gen.ts were left alone.'])
  })

  it('takes the imports back when the move itself fails', async () => {
    report = { moved: [], left: [{ path: MOVE.from, reason: { type: 'failed', message: 'disk full' } }] }
    answers = [Promise.resolve(editsOf(APP))]
    await expect(move([MOVE])).rejects.toThrow('changed back')
    expect(undo).toHaveBeenCalledWith(ROOT, ['e1'])
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('leaves the move to the plain way when nothing was changed', async () => {
    report = { id: null, written: [], moved: [], left: [{ path: MOVE.from, reason: { type: 'exists' } }] }
    answers = [Promise.resolve(editsOf(APP))]
    expect(await move([MOVE])).toBe('plain')
    expect(undo).not.toHaveBeenCalled()
  })

  it('says that a second move has to wait', async () => {
    const first = later()
    answers = [first.promise]
    const moving = move([MOVE])
    expect(await move([{ ...MOVE, from: '/shop/b.ts' }])).toBe('cancelled')
    expect(toast.info).toHaveBeenCalledTimes(1)
    first.answer(null)
    expect(await moving).toBe('plain')
  })

  it('leaves unsaved text alone that no server has, as in a diff, and names it', async () => {
    unsaved = [{ path: APP, text: 'a line more\nimport' }]
    answers = [Promise.resolve(editsOf(APP, GEN))]
    expect(await move([MOVE])).toBe('moved')
    expect(editedPaths()).toEqual([GEN])
    expect(textsOf(toast.warning)).toEqual(['The imports in app.ts were left alone.'])
  })

  it('updates the unsaved text of a tab, which the server has', async () => {
    unsaved = [{ path: APP, text: 'import' }]
    answers = [Promise.resolve(editsOf(APP))]
    expect(await move([MOVE])).toBe('moved')
    expect(editedPaths()).toEqual([APP])
  })

  it('sees that the text changed when the server names the file by its real path', async () => {
    const [first, second] = [later(), later()]
    answers = [first.promise, second.promise]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    type(APP)
    first.answer(editsOf('/real/shop/app.ts', '/real/shop/gen.ts'))
    await vi.advanceTimersByTimeAsync(10)
    expect(asked).toBe(2)
    type(APP)
    second.answer(editsOf('/real/shop/app.ts', '/real/shop/gen.ts'))
    expect(await moving).toBe('moved')
    expect(editedPaths()).toEqual([GEN])
  })

  it('asks again when a closed file was written after the question', async () => {
    marked = { [GEN]: { locked: { type: 'changed' } } }
    const second = later()
    answers = [Promise.resolve(editsOf(APP, GEN)), second.promise]
    const moving = move([MOVE])
    await vi.advanceTimersByTimeAsync(10)
    expect(asked).toBe(2)
    expect(editsPrepare.mock.lastCall?.[4]).toBe(Date.now() - 10)
    marked = {}
    second.answer(editsOf(APP, GEN))
    expect(await moving).toBe('moved')
    expect(editedPaths()).toEqual([APP, GEN])
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('names what would have changed when only the plain move works', async () => {
    refused = [{ path: MOVE.from, reason: { type: 'exists' } }]
    answers = [Promise.resolve(editsOf(APP))]
    expect(await move([MOVE])).toBe('plain')
    expect(textsOf(toast.warning)).toEqual(['The imports in app.ts were left alone.'])
  })

  it('says nothing about imports when the plain move fails too', async () => {
    refused = [{ path: MOVE.from, reason: { type: 'exists' } }]
    answers = [Promise.resolve(editsOf(APP))]
    plain.mockRejectedValueOnce(new Error('taken'))
    await expect(move([MOVE])).rejects.toThrow('taken')
    expect(toast.warning).not.toHaveBeenCalled()
  })
})
