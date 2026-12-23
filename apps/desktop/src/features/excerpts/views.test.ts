import '@/lib/page-stub'
import type { TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpectedFile, FileRead, FileWrite, TextFormat } from '@/lib/ipc'

const disk = new Map<string, { text: string; format: TextFormat }>()
const LF: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }
const CRLF_BOM: TextFormat = { encoding: 'utf8Bom', lineEnding: 'crlf' }

const versionOf = (path: string) => {
  const file = disk.get(path)
  return file ? JSON.stringify(file) : null
}

vi.mock('@/features/environments/utils', () => ({
  readFileAt: (path: string): Promise<FileRead> => {
    const file = disk.get(path)
    return Promise.resolve(file ? { type: 'text', ...file, version: versionOf(path) ?? '' } : { type: 'missing' })
  },
  writeFileAt: (path: string, text: string, format: TextFormat, expected: ExpectedFile): Promise<FileWrite> => {
    const version = versionOf(path)
    const isExpected =
      expected.type === 'any' || (expected.type === 'missing' ? version === null : version === expected.version)
    if (!isExpected) return Promise.resolve({ type: 'changed' })
    disk.set(path, { text, format })
    return Promise.resolve({ type: 'written', version: versionOf(path) ?? '' })
  },
  refuseOnRemote: () => undefined
}))
vi.mock('@/features/language-server/extensions', () => ({ languageFeatures: () => [] }))
vi.mock('@/features/language-server/completion-extension', () => ({ completionFeatures: () => [] }))
vi.mock('@/features/language-server/utils', () => ({
  changeDocument: () => undefined,
  closeDocument: () => undefined,
  isLanguagePath: () => false,
  openDocument: () => undefined,
  saveDocument: () => undefined
}))
const formatDocument = vi.fn(() => Promise.resolve<string | null>(null))
vi.mock('@/features/formatter/utils', () => ({ formatDocument }))
vi.mock('@/features/workspace/utils', () => ({ projectRootOf: () => '/p' }))
vi.mock('@/features/editor/utils', () => ({ displayPath: (path: string) => path }))
const info = vi.fn()
const warning = vi.fn()
vi.mock('sonner', () => ({ toast: { info, warning, error: vi.fn() } }))

const { useSettings } = await import('@/features/settings/store')
const { useEditor } = await import('@/features/editor/store')
const { openDocuments } = await import('@/features/editor/tabs')
const buffers = await import('@/features/editor/buffers')
const { useExcerpts } = await import('./store')
const { attachExcerpts, detachExcerpts, openExcerpts, redoEdit, undoEdit } = await import('./views')
const { saveFiles } = await import('./save')

const A = '/p/a.ts'
const B = '/p/b.ts'
const numbered = (name: string) => Array.from({ length: 40 }, (_, index) => `${name}${index + 1};`).join('\n')

const dirty = () => Object.entries(useEditor.getState().dirty).flatMap(([path, isDirty]) => (isDirty ? [path] : []))
const tabId = () =>
  useEditor
    .getState()
    .groups.flatMap((group) => group.tabs)
    .find((tab) => tab.kind === 'excerpts')?.id ?? ''
const fileText = (path: string) => buffers.docOfId(path)?.toString()

const showWith = (attach: (view: EditorView) => void, start?: EditorView['state']) => {
  const view = {
    state: start as EditorView['state'],
    composing: false,
    scrollSnapshot: () => null,
    setState: (state: EditorView['state']) => {
      view.state = state
    },
    dispatch: (...specs: Array<TransactionSpec>) => {
      const transaction = view.state.update(...specs)
      const update = {
        view,
        startState: view.state,
        state: transaction.state,
        changes: transaction.changes,
        docChanged: transaction.docChanged,
        selectionSet: transaction.selection !== undefined,
        transactions: [transaction]
      }
      view.state = transaction.state
      for (const listener of transaction.state.facet(EditorView.updateListener)) listener(update as never)
    },
    text: () => view.state.doc.toString()
  }
  attach(view as never)
  return view
}

const open = async (paths = [A, B], line = 10) => {
  await openExcerpts(
    'Search: x',
    paths.map((path) => ({ path, places: [{ first: line, last: line }] }))
  )
  const id = tabId()
  return showWith((view) => attachExcerpts(id, view))
}

type View = Awaited<ReturnType<typeof open>>

const type = (view: View, ...edits: Array<[at: string, insert: string]>) =>
  view.dispatch({
    changes: edits.map(([at, insert]) => ({ from: view.text().indexOf(at), insert })),
    userEvent: 'input.type'
  })

const undo = (view: View) => undoEdit(view as never)
const redo = (view: View) => redoEdit(view as never)

const save = () => saveFiles([A, B])

beforeEach(() => {
  vi.useRealTimers()
  formatDocument.mockReset().mockResolvedValue(null)
  info.mockReset()
  warning.mockReset()
  useSettings.setState({ formatOnSave: false })
  const { groups, removeTabs } = useEditor.getState()
  removeTabs(groups.flatMap((group) => group.tabs.map((tab) => ({ groupId: group.id, tabId: tab.id }))))
  disk.clear()
  disk.set(A, { text: numbered('a'), format: LF })
  disk.set(B, { text: numbered('b'), format: CRLF_BOM })
})

describe('editing', () => {
  it('writes each file as it was, but for the edits', async () => {
    const view = await open()
    type(view, ['a10;', 'X'], ['b12;', 'Y'])
    expect(dirty().toSorted()).toEqual([A, B])
    await save()
    expect(dirty()).toEqual([])
    expect(disk.get(A)).toEqual({ text: numbered('a').replace('a10;', 'Xa10;'), format: LF })
    expect(disk.get(B)).toEqual({ text: numbered('b').replace('b12;', 'Yb12;'), format: CRLF_BOM })
  })

  it('writes only the files that were changed', async () => {
    const view = await open()
    const before = disk.get(B)
    type(view, ['a10;', 'X'])
    await save()
    expect(disk.get(B)).toBe(before)
  })

  it('cuts a deletion to the excerpts and refuses to move a line into the next file', async () => {
    const view = await open()
    const text = view.text()
    const [from, to] = [text.indexOf('a13;'), text.indexOf('b8;')]
    view.dispatch({ changes: { from, to, insert: 'X' }, userEvent: 'input.type' })
    expect(fileText(A)).toBe(numbered('a').replace('a13;', 'X'))
    expect(fileText(B)).toBe(numbered('b').replace('b7;\n', ''))
    undo(view)
    expect(view.text()).toBe(text)
    view.dispatch({
      changes: [
        { from, insert: 'b7;\n' },
        { from: from + 4, to: from + 8 }
      ],
      userEvent: 'move.line'
    })
    expect(view.text()).toBe(text)
  })
})

describe('the same file elsewhere', () => {
  const slotOf = async (groupId: string) => {
    const slot = await buffers.loadBuffer(A, groupId, 13, false)
    if (!slot) throw new Error('not open')
    return slot
  }

  it('goes both ways between a tab, a Peek and the excerpts', async () => {
    useEditor.getState().openFile(A)
    const tab = await slotOf(useEditor.getState().focusedGroupId)
    const peek = await slotOf(buffers.openPeekGroup(1, A, () => undefined))
    const view = await open()
    type(view, ['a10;', 'X'])
    expect(tab.state.doc.toString()).toContain('Xa10;')
    expect(peek.state.doc.toString()).toContain('Xa10;')
    const shown = showWith((host) => {
      tab.view = host
    }, tab.state)
    shown.dispatch({ changes: { from: shown.text().indexOf('a11;'), insert: 'T' } })
    expect(view.text()).toContain('Ta11;')
    expect(peek.state.doc.toString()).toContain('Ta11;')
    Object.assign(tab, { state: shown.state, view: null })
    buffers.closePeekGroup(1)
    expect(fileText(A)).toContain('Xa10;\nTa11;')
  })

  it('keeps unsaved text when the tab of the file closes first, or the excerpts do', async () => {
    const view = await open()
    type(view, ['a10;', 'X'])
    useEditor.getState().openFile(A)
    const { focusedGroupId, removeTabs } = useEditor.getState()
    await slotOf(focusedGroupId)
    removeTabs([{ groupId: focusedGroupId, tabId: A }])
    expect(fileText(A)).toContain('Xa10;')
    expect(dirty()).toEqual([A])
    useEditor.getState().openFile(A)
    removeTabs([{ groupId: focusedGroupId, tabId: tabId() }])
    expect(fileText(A)).toContain('Xa10;')
    expect(dirty()).toEqual([A])
    await buffers.saveDoc(A)
    expect(disk.get(A)?.text).toContain('Xa10;')
  })

  it('shows a change made while its tab is not in front', async () => {
    const view = await open()
    detachExcerpts(tabId(), view as never)
    disk.set(A, { text: `new;\n${numbered('a').replace('a10;', 'AGENT;')}`, format: LF })
    await buffers.syncWithDisk(A)
    const again = showWith((host) => attachExcerpts(tabId(), host))
    expect(again.text()).toContain('a9;\nAGENT;\na11;')
    type(again, ['AGENT', 'X'])
    expect(fileText(A)).toContain('new;')
    expect(fileText(A)).toContain('XAGENT;')
  })
})

describe('a file that changes on disk', () => {
  it('is not saved over, while the others are', async () => {
    const view = await open()
    type(view, ['a10;', 'X'], ['b10;', 'Y'])
    disk.set(A, { text: numbered('a').replace('a10;', 'theirs;'), format: LF })
    await save()
    expect(disk.get(A)?.text).toContain('theirs;')
    expect(disk.get(B)?.text).toContain('Yb10;')
    expect(dirty()).toEqual([A])
    expect(useEditor.getState().diskChanges[A]?.kind).toBe('changed')
    expect(warning).toHaveBeenCalledOnce()
    buffers.takeTheirs(A)
    expect(view.text()).toContain('theirs;')
    expect(view.text()).not.toContain('Xa10;')
  })

  it('keeps the text of a deleted file', async () => {
    const view = await open()
    type(view, ['a10;', 'X'])
    disk.delete(A)
    await buffers.syncWithDisk(A)
    expect(useEditor.getState().diskChanges[A]?.kind).toBe('gone')
    expect(view.text()).toContain('Xa10;')
    await save()
    expect(disk.get(A)?.text).toContain('Xa10;')
  })
})

describe('undo', () => {
  it('takes back one edit in every file, and makes it again', async () => {
    const view = await open()
    const text = view.text()
    type(view, ['a10;', 'X'], ['b10;', 'Y'])
    undo(view)
    expect(view.text()).toBe(text)
    expect(dirty()).toEqual([])
    redo(view)
    expect(dirty().toSorted()).toEqual([A, B])
    expect(fileText(B)).toContain('Yb10;')
  })

  it('leaves a place alone that was changed since, and names its file', async () => {
    const view = await open()
    type(view, ['a10;', 'X'], ['b10;', 'Y'])
    const at = fileText(A)?.indexOf('Xa10;') ?? 0
    buffers.editDoc(A, { from: at, to: at + 2, insert: 'agent' })
    undo(view)
    expect(fileText(A)).toContain('agent10;')
    expect(fileText(B)).toBe(numbered('b'))
    expect(info).toHaveBeenCalledWith(expect.stringContaining('a.ts'))
  })

  it('moves with what a formatter did on the save', async () => {
    useSettings.setState({ formatOnSave: true })
    const view = await open([A])
    type(view, ['a10;', 'X'])
    formatDocument.mockImplementation(((_root: string, _path: string, text: string) =>
      Promise.resolve(text.replace('a1;', 'first;'))) as never)
    await save()
    expect(disk.get(A)?.text).toContain('first;')
    expect(dirty()).toEqual([])
    undo(view)
    expect(fileText(A)).toBe(numbered('a').replace('a1;', 'first;'))
  })
})

describe('files that move', () => {
  it('keeps unsaved text and saves it under the new name', async () => {
    const MOVED = '/p/moved.ts'
    const view = await open()
    type(view, ['a10;', 'X'])
    const file = disk.get(A)
    disk.delete(A)
    if (file) disk.set(MOVED, file)
    buffers.followMovedFiles([{ from: A, to: MOVED }])
    await vi.waitFor(() => expect(fileText(MOVED)).toContain('Xa10;'))
    await new Promise((resolve) => setTimeout(resolve))
    expect(dirty()).toEqual([MOVED])
    type(view, ['a11;', 'Y'])
    expect(fileText(MOVED)).toContain('Xa10;\nYa11;')
    await saveFiles([MOVED])
    expect(disk.get(MOVED)?.text).toContain('Xa10;\nYa11;')
    expect(disk.has(A)).toBe(false)
  })
})

describe('what is shown', () => {
  it('names files it cannot open and holds only those it shows', async () => {
    await open([A, '/p/none.ts'])
    expect(openDocuments(useEditor.getState().groups).map(({ id }) => id)).toEqual([A])
    expect(useExcerpts.getState().byTab[tabId()]?.unread.map(({ path }) => path)).toEqual(['/p/none.ts'])
  })

  it('counts the places past the limit', async () => {
    const paths = Array.from({ length: 320 }, (_, index) => `/p/${index}.ts`)
    for (const path of paths) disk.set(path, { text: numbered('x'), format: LF })
    await open(paths)
    expect(useExcerpts.getState().byTab[tabId()]).toMatchObject({ count: 300, hidden: 20 })
  })
})
