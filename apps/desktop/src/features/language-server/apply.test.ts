import '@/lib/page-stub'
import { ChangeSet, Text } from '@codemirror/state'
import type { ChangeSpec } from '@codemirror/state'
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditStep, PreparedEdits } from '@/lib/ipc'

i18n.loadAndActivate({ locale: 'en', messages: {} })

const PATH = '/shop/a.ts'
const OTHER = '/shop/b.ts'
const label = { kind: 'fix', from: 'Fix', to: '' } as const

let open = new Map<string, Text>()
let unsaved: Array<{ path: string; text: string }> = []
let version = 1
let insert = '// tidy\n'
let answer: (value: unknown) => void = () => {}

const editsPrepare = vi.fn((_root: string, steps: Array<EditStep>): Promise<PreparedEdits> => {
  const paths = steps.flatMap((step) => (step.type === 'edit' ? [step.path] : []))
  return Promise.resolve({
    files: paths.map((path) => ({ path, version: 'v', count: 1, matches: [] })),
    edits: paths.map((path) => ({ path, version: 'v', edits: [{ from: 0, to: 0, insert }] })),
    ops: [],
    refused: []
  })
})
const showChanges = vi.fn()

const readyClient = () => ({
  server: 'ts',
  root: '/shop',
  file: { uri: `file://${PATH}`, doc: open.get(PATH) },
  client: {
    serverCapabilities: { codeActionProvider: true },
    request: () => new Promise((resolve) => (answer = resolve))
  }
})

vi.mock('@/lib/ipc', () => ({ ipc: { editsPrepare } }))
vi.mock('@/features/search/changes', () => ({ showChanges }))
vi.mock('@/features/settings/store', () => ({
  useSettings: { getState: () => ({ organizeImportsOnSave: true }) }
}))
vi.mock('@/features/editor/buffers', () => ({
  stateOfDoc: () => null,
  unsavedTexts: () => unsaved,
  editUnchangedDoc: (path: string, before: Text, changes: ChangeSpec) => {
    if (open.get(path)?.eq(before) !== true) return false
    open.set(path, ChangeSet.of(changes, before.length).apply(before))
    return true
  }
}))
vi.mock('./utils', () => ({
  answerServerEdits: () => {},
  diagnosticsOf: () => [],
  openTexts: () => new Map(open),
  readyClients: () => [readyClient()],
  rootClients: () => [],
  versionsAt: () => new Map([[PATH, version]])
}))

const { applyServerEdit } = await import('./apply')
const { organizeImports } = await import('./actions')
const { runSaveSteps } = await import('@/features/editor/save-steps')
const { serverEditOf } = await import('./workspace-edit')

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
const change = (path: string, at: number | null = null) => ({
  documentChanges: [{ textDocument: { uri: `file://${path}`, version: at }, edits: [{ range, newText: insert }] }]
})
const request = () => ({ root: '/shop', server: 'ts', label, path: PATH, before: { texts: new Map(open), at: 5 } })
const textNow = () => open.get(PATH)?.toString()

beforeEach(() => {
  vi.clearAllMocks()
  open = new Map([[PATH, Text.of(['one'])]])
  unsaved = []
  version = 1
  insert = '// tidy\n'
})
afterEach(() => void vi.useRealTimers())

describe('an edit of a language server', () => {
  it('goes into the editor when only the current file changes', async () => {
    expect(await applyServerEdit(serverEditOf(change(PATH, 1)), request())).toBe('applied')
    expect(textNow()).toBe('// tidy\none')
  })

  it('is refused when the text changed since the server was asked', async () => {
    const asked = request()
    open.set(PATH, Text.of(['typed', 'one']))
    await expect(applyServerEdit(serverEditOf(change(PATH)), asked)).rejects.toThrow('text changed')
    expect(textNow()).toBe('typed\none')
  })

  it('is refused when it was made for an older version', async () => {
    version = 2
    await expect(applyServerEdit(serverEditOf(change(PATH, 1)), request())).rejects.toThrow('text changed')
    expect(editsPrepare).not.toHaveBeenCalled()
  })

  it('is refused when the text changes while it is prepared', async () => {
    const applying = applyServerEdit(serverEditOf(change(PATH)), request())
    await Promise.resolve()
    open.set(PATH, Text.of(['typed', 'one']))
    await expect(applying).rejects.toThrow('text changed')
    expect(textNow()).toBe('typed\none')
  })

  it('changes nothing when it gives the same text', async () => {
    insert = ''
    expect(await applyServerEdit(serverEditOf(change(PATH)), request())).toBe('nothing')
  })

  it('is shown first when it changes another file, and left out of a save', async () => {
    expect(await applyServerEdit(serverEditOf(change(OTHER)), request())).toBe('shown')
    expect(showChanges).toHaveBeenCalledTimes(1)
    expect(await applyServerEdit(serverEditOf(change(OTHER)), { ...request(), isQuiet: true })).toBe('elsewhere')
    expect(showChanges).toHaveBeenCalledTimes(1)
  })
})

describe('a rename while a diff has unsaved text', () => {
  it('leaves that file alone and says why', async () => {
    unsaved = [{ path: OTHER, text: 'only in the diff' }]
    const edit = { documentChanges: [...change(PATH).documentChanges, ...change(OTHER).documentChanges] }
    expect(await applyServerEdit(serverEditOf(edit), request())).toBe('shown')
    const prepared = showChanges.mock.lastCall?.[2] as PreparedEdits
    expect(prepared.edits.map(({ path }) => path)).toEqual([PATH])
    expect(prepared.files.map(({ locked }) => locked?.type)).toEqual([undefined, 'unsaved'])
  })
})

describe('organized imports on save', () => {
  const organized = () => [{ title: 'Organize', kind: 'source.organizeImports', edit: change(PATH) }]

  it('are there before the save goes on', async () => {
    const saving = runSaveSteps(PATH)
    answer(organized())
    await saving
    expect(textNow()).toBe('// tidy\none')
  })

  it('come too late after three seconds and change nothing', async () => {
    vi.useFakeTimers()
    const saving = runSaveSteps(PATH)
    await vi.advanceTimersByTimeAsync(3000)
    await saving
    answer(organized())
    await vi.advanceTimersByTimeAsync(100)
    expect(textNow()).toBe('one')
  })
})

describe('the command to organize imports', () => {
  it('removes unused ones before it sorts', async () => {
    const work = organizeImports(PATH)
    const answerFirst = answer
    answerFirst([{ title: 'Remove unused', kind: 'source.removeUnusedImports.ts', edit: change(PATH) }])
    await vi.waitFor(() => expect(answer).not.toBe(answerFirst))
    insert = '// sorted\n'
    answer([{ title: 'Organize', kind: 'source.organizeImports', edit: change(PATH) }])
    expect(await work).toBe('applied')
    expect(textNow()).toBe('// sorted\n// tidy\none')
  })
})
