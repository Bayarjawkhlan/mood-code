import '@/lib/page-stub'
import { Text } from '@codemirror/state'
import type { StateCommand, TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Thread } from '@/features/workspace/types'
import type { EditorConfig, ExpectedFile, FileRead, FileWrite, TextFormat } from '@/lib/ipc'
import type { Draft } from './buffers'
import { joinLines, sortLinesUp } from './line-commands'
import { transpose } from './transpose'

const disk = new Map<string, { text: string; format: TextFormat }>()
const LF: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }

let slowRead: Promise<void> | null = null
let special: FileRead | null = null

const versionOf = (path: string) => {
  const file = disk.get(path)
  return file ? JSON.stringify(file) : null
}

vi.mock('@/features/environments/utils', () => ({
  readFileAt: async (path: string): Promise<FileRead> => {
    const file = disk.get(path)
    const read: FileRead = file ? { type: 'text', ...file, version: versionOf(path) ?? '' } : { type: 'missing' }
    await slowRead
    return special ?? read
  },
  writeFileAt: (path: string, text: string, format: TextFormat, expected: ExpectedFile): Promise<FileWrite> => {
    const version = versionOf(path)
    const isExpected =
      expected.type === 'any' || (expected.type === 'missing' ? version === null : version === expected.version)
    if (!isExpected) return Promise.resolve({ type: 'changed' })
    disk.set(path, { text, format })
    return Promise.resolve({ type: 'written', version: versionOf(path) ?? '' })
  }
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

const { ipc } = await import('@/lib/ipc')
const { useSettings } = await import('@/features/settings/store')
const { useWorkspace } = await import('@/features/workspace/store')
const { useEditor } = await import('./store')
const {
  closePeekGroup,
  draftOf,
  editUnsavedText,
  followMovedFiles,
  loadDiffBuffer,
  formatTab,
  keepMine,
  loadBuffer,
  mergeBoth,
  openDrafts,
  openPeekGroup,
  positionOf,
  reopenAs,
  restoreDraft,
  saveDoc,
  setFormat,
  syncWithDisk,
  takeTheirs,
  unsavedTexts
} = await import('./buffers')

const PATH = '/p/a.ts'
const BASE = 'one\ntwo\nthree\nfour\nfive\n'

const write = (text: string, format = LF) => disk.set(PATH, { text, format })
const onDisk = () => disk.get(PATH)?.text
const press = async (command: StateCommand, at: number) => {
  const slot = await open()
  const state = slot.state.update({ selection: { anchor: at } }).state
  command({ state, dispatch: (transaction) => (slot.state = transaction.state) })
}
const change = () => useEditor.getState().diskChanges[PATH]
const isDirty = () => useEditor.getState().dirty[PATH] === true

const open = async () => {
  useEditor.getState().openFile(PATH)
  const slot = await loadBuffer(PATH, useEditor.getState().focusedGroupId, 13, false)
  if (!slot) throw new Error('not open')
  return slot
}

const text = async () => (await open()).state.doc.toString()

const edit = async (from: string, to: string) => {
  const slot = await open()
  const at = slot.state.doc.toString().indexOf(from)
  slot.state = slot.state.update({ changes: { from: at, to: at + from.length, insert: to } }).state
  useEditor.getState().setDirty(PATH, true)
}

// Every file here is in a thread's worktree, not in a project folder.
useWorkspace.setState({
  threads: [{ projectId: 'p', worktree: { path: '/p/' }, turnStartedAt: null }] as unknown as Array<Thread>
})

beforeEach(() => {
  vi.useRealTimers()
  slowRead = null
  special = null
  formatDocument.mockReset().mockResolvedValue(null)
  const { groups, removeTabs } = useEditor.getState()
  removeTabs(groups.flatMap((group) => group.tabs.map((tab) => ({ groupId: group.id, tabId: tab.id }))))
  write(BASE)
})

describe('a file that changes on disk', () => {
  it('reloads when it has no edits', async () => {
    await open()
    write('one\ntwo\n3\nfour\nfive\n')
    await syncWithDisk(PATH)
    expect(await text()).toBe('one\ntwo\n3\nfour\nfive\n')
    expect(change()).toBeUndefined()
    expect(isDirty()).toBe(false)
  })

  it('keeps edits, asks, and is not overwritten by a save', async () => {
    await edit('one', 'ONE')
    write(BASE.replace('two', 'TWO'))
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE.replace('two', 'TWO'))
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
    expect(change()).toMatchObject({ kind: 'changed', canMerge: false, saves: 1 })
    await saveDoc(PATH)
    expect(change()?.saves).toBe(2)
    expect(onDisk()).toBe(BASE.replace('two', 'TWO'))
  })

  it('does not format a text whose save has to ask first', async () => {
    formatDocument.mockResolvedValue('formatted')
    await edit('one', 'ONE')
    write('theirs')
    await saveDoc(PATH)
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
  })

  it('writes mine only after Keep mine', async () => {
    await edit('one', 'ONE')
    write('theirs')
    await syncWithDisk(PATH)
    keepMine(PATH)
    expect(change()).toBeUndefined()
    expect(isDirty()).toBe(true)
    expect(onDisk()).toBe('theirs')
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE.replace('one', 'ONE'))
    expect(isDirty()).toBe(false)
  })

  it('asks again when it changes after Keep mine', async () => {
    await edit('one', 'ONE')
    write('theirs')
    await syncWithDisk(PATH)
    keepMine(PATH)
    write('theirs again')
    await saveDoc(PATH)
    expect(change()?.kind).toBe('changed')
    expect(onDisk()).toBe('theirs again')
  })

  it('takes theirs', async () => {
    await edit('one', 'ONE')
    write('theirs', { encoding: 'utf8Bom', lineEnding: 'crlf' })
    await syncWithDisk(PATH)
    takeTheirs(PATH)
    expect(await text()).toBe('theirs')
    expect(isDirty()).toBe(false)
    expect(change()).toBeUndefined()
  })

  it('merges edits of different places', async () => {
    await edit('one', 'ONE')
    write(BASE.replace('five', 'FIVE'))
    await syncWithDisk(PATH)
    expect(change()?.canMerge).toBe(true)
    mergeBoth(PATH)
    expect(await text()).toBe('ONE\ntwo\nthree\nfour\nFIVE\n')
    expect(isDirty()).toBe(true)
    await saveDoc(PATH)
    expect(onDisk()).toBe('ONE\ntwo\nthree\nfour\nFIVE\n')
  })

  it('stays quiet when both sides are the same or only the line endings differ', async () => {
    await edit('one', 'ONE')
    write(BASE.replace('one', 'ONE'))
    await syncWithDisk(PATH)
    expect(isDirty()).toBe(false)
    await edit('two', 'TWO')
    write(BASE.replace('one', 'ONE'), { encoding: 'utf8', lineEnding: 'crlf' })
    await syncWithDisk(PATH)
    expect(change()).toBeUndefined()
    await saveDoc(PATH)
    expect(disk.get(PATH)?.format.lineEnding).toBe('crlf')
  })

  it('says a file is gone, keeps its text and writes it again', async () => {
    await open()
    disk.delete(PATH)
    await syncWithDisk(PATH)
    expect(change()?.kind).toBe('gone')
    expect(await text()).toBe(BASE)
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE)
    expect(change()).toBeUndefined()
  })

  it('does not call a file gone that comes back at once', async () => {
    await open()
    disk.delete(PATH)
    const sync = syncWithDisk(PATH)
    write('new')
    await sync
    expect(change()).toBeUndefined()
    expect(await text()).toBe('new')
  })
})

describe('unsaved text from before a restart', () => {
  const restore = async (meanwhile: (text: string) => string | null) => {
    await edit('one', 'ONE')
    const draft = draftOf(PATH)
    if (!draft) throw new Error('no draft')
    const { groups, removeTabs } = useEditor.getState()
    removeTabs(groups.flatMap((group) => group.tabs.map((tab) => ({ groupId: group.id, tabId: tab.id }))))
    const after = meanwhile(BASE)
    if (after === null) disk.delete(PATH)
    else write(after)
    useEditor.getState().openFile(PATH)
    restoreDraft(PATH, draft)
    await openDrafts()
  }

  it('is back and saves when nobody touched the file', async () => {
    await restore((before) => before)
    expect(isDirty()).toBe(true)
    expect(change()).toBeUndefined()
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE.replace('one', 'ONE'))
  })

  it('asks when the file changed meanwhile', async () => {
    await restore((before) => before.replace('five', 'FIVE'))
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
    expect(change()).toMatchObject({ kind: 'changed', canMerge: true })
  })

  it('is back when the file is gone', async () => {
    await restore(() => null)
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
    expect(change()?.kind).toBe('gone')
    expect(isDirty()).toBe(true)
  })
})

describe('unsaved text changed from outside its editor', () => {
  it('changes in an open file, but not when it was typed in meanwhile', async () => {
    await edit('one', 'ONE')
    const [before] = unsavedTexts()
    if (!before) throw new Error('nothing unsaved')
    expect(editUnsavedText(before, { from: 0, to: 3, insert: 'two' })).toBe(true)
    expect(await text()).toBe(BASE.replace('one', 'two'))
    expect(editUnsavedText(before, { from: 0, to: 3, insert: 'x' })).toBe(false)
    expect(onDisk()).toBe(BASE)
  })

  it('changes in a file that has not opened since the restart', () => {
    useEditor.getState().openFile(PATH)
    const format = LF
    restoreDraft(PATH, { doc: Text.of(['mine']), saved: null, savedFormat: format, format, version: null })
    const [before] = unsavedTexts()
    if (!before) throw new Error('nothing unsaved')
    expect(editUnsavedText(before, { from: 0, to: 4, insert: 'ours' })).toBe(true)
    expect(unsavedTexts().map((unsaved) => unsaved.text)).toEqual(['ours'])
  })
})

describe('a file that moves while it is open', () => {
  it('keeps its cursor', async () => {
    const slot = await open()
    slot.state = slot.state.update({ selection: { anchor: 9 } }).state
    const to = '/p/b.ts'
    followMovedFiles([{ from: PATH, to }])
    disk.set(to, { text: BASE, format: LF })
    const moved = await loadBuffer(to, useEditor.getState().focusedGroupId, 13, false)
    expect(moved?.state.selection.main.head).toBe(9)
    expect(positionOf(useEditor.getState().focusedGroupId, to)?.ranges).toEqual([[9, 9]])
  })
})

describe('a diff whose file moves while it is saved', () => {
  it('is saved at the new place, and can be saved again', async () => {
    useSettings.setState({ formatOnSave: true })
    const [id, to] = [`diff:${PATH}`, '/p/moved.ts']
    const versions = { original: '', modified: { text: BASE, format: LF, version: versionOf(PATH) ?? '' } }
    vi.spyOn(ipc, 'gitFileVersions').mockResolvedValue(versions)
    useEditor.getState().openDiff('/p', 'a.ts')
    const doc = Text.of(['mine'])
    const saved = Text.of(BASE.split('\n'))
    restoreDraft(id, { doc, saved, savedFormat: LF, format: LF, version: versions.modified.version })
    await loadDiffBuffer(id, '/p', 'a.ts', PATH)

    let formatted: (text: string | null) => void = () => {}
    formatDocument.mockImplementationOnce(() => new Promise((resolve) => (formatted = resolve)))
    const saving = saveDoc(id)
    await vi.waitFor(() => expect(formatDocument).toHaveBeenCalled())
    const file = disk.get(PATH)
    if (file) disk.set(to, file)
    disk.delete(PATH)
    followMovedFiles([{ from: PATH, to }])
    formatted(null)
    await saving
    expect(disk.get(to)?.text).toBe('mine')
    expect(disk.has(PATH)).toBe(false)
    expect(useEditor.getState().dirty[`diff:${to}`] ?? false).toBe(false)

    const again = saveDoc(`diff:${to}`).then(() => 'saved')
    expect(await Promise.race([again, new Promise((resolve) => setTimeout(resolve, 200))])).toBe('saved')
    disk.delete(to)
  })
})

describe('what a save changes besides the edit', () => {
  const NOTHING: EditorConfig = {
    indentStyle: null,
    indentSize: null,
    tabWidth: null,
    lineEnding: null,
    finalNewline: null,
    trimTrailingSpaces: null,
    maxLineLength: null
  }

  beforeEach(() => {
    vi.spyOn(ipc, 'editorConfig').mockResolvedValue(NOTHING)
    useSettings.setState({ trimTrailingSpaces: false, finalNewline: false })
  })

  it('is nothing by default', async () => {
    write('one  \ntwo')
    await edit('two', '2 ')
    await saveDoc(PATH)
    expect(onDisk()).toBe('one  \n2 ')
  })

  it('is what .editorconfig asks for, before the settings', async () => {
    vi.spyOn(ipc, 'editorConfig').mockResolvedValue({
      ...NOTHING,
      lineEnding: 'crlf',
      trimTrailingSpaces: true,
      finalNewline: false
    })
    useSettings.setState({ finalNewline: true })
    write('one  \ntwo')
    await edit('two', '2 ')
    await saveDoc(PATH)
    expect(disk.get(PATH)).toEqual({ text: 'one\n2', format: { ...LF, lineEnding: 'crlf' } })
    expect(isDirty()).toBe(false)
  })

  it('keeps line endings the user chose by hand', async () => {
    vi.spyOn(ipc, 'editorConfig').mockResolvedValue({ ...NOTHING, lineEnding: 'lf' })
    await open()
    setFormat(PATH, { lineEnding: 'crlf' })
    await saveDoc(PATH)
    await saveDoc(PATH)
    expect(disk.get(PATH)?.format.lineEnding).toBe('crlf')
  })

  it('has the same line endings after lines were joined, sorted and swapped', async () => {
    const format: TextFormat = { ...LF, lineEnding: 'crlf' }
    write('pear\nfig\napple\n', format)
    await press(sortLinesUp, 0)
    await press(joinLines, 6)
    await press(transpose, 1)
    useEditor.getState().setDirty(PATH, true)
    await saveDoc(PATH)
    expect(disk.get(PATH)).toEqual({ text: 'paple\nfig pear\n', format })
  })

  it('waits while the user types, until the file is left', async () => {
    useSettings.setState({ trimTrailingSpaces: true })
    formatDocument.mockResolvedValue('formatted\n')
    await edit('one', 'one ')
    await saveDoc(PATH, 'typing')
    expect(onDisk()).toBe(BASE.replace('one', 'one '))
    expect(formatDocument).not.toHaveBeenCalled()
    await saveDoc(PATH, 'left')
    expect(onDisk()).toBe('formatted\n')
  })

  it('never asks or writes by itself over a change on disk', async () => {
    await edit('one', 'ONE')
    write('theirs')
    await saveDoc(PATH, 'typing')
    await saveDoc(PATH, 'left')
    expect(onDisk()).toBe('theirs')
    expect(change()).toMatchObject({ kind: 'changed', saves: 0 })
  })

  it('does not bring back a deleted file by itself', async () => {
    await edit('one', 'ONE')
    disk.delete(PATH)
    await saveDoc(PATH, 'left')
    expect(onDisk()).toBeUndefined()
  })
})

describe('a formatter that writes Windows line breaks', () => {
  it('changes only what it formatted, and the file keeps its own endings', async () => {
    write('a\nb\n', { ...LF, lineEnding: 'crlf' })
    formatDocument.mockResolvedValue('a\r\nb\r\n')
    await edit('b', 'b')
    await saveDoc(PATH)
    expect(disk.get(PATH)).toEqual({ text: 'a\nb\n', format: { ...LF, lineEnding: 'crlf' } })
    formatDocument.mockResolvedValue('a;\r\nb;\r\n')
    write('a\nb\n')
    await syncWithDisk(PATH)
    await formatTab(PATH)
    expect(await text()).toBe('a;\nb;\n')
    await saveDoc(PATH)
    expect(disk.get(PATH)).toEqual({ text: 'a;\nb;\n', format: LF })
  })
})

describe('what reaches the disk late', () => {
  it('does not put the old text back when a read ends after a save', async () => {
    await edit('one', 'ONE')
    let finish = () => undefined as void
    slowRead = new Promise((resolve) => {
      finish = resolve
    })
    const reading = syncWithDisk(PATH)
    // The read begins once no save is running.
    await new Promise((resolve) => setTimeout(resolve))
    slowRead = null
    await saveDoc(PATH)
    finish()
    await reading
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
    expect(isDirty()).toBe(false)
  })

  it('leaves the text of an agent as it is when the file is left', async () => {
    formatDocument.mockResolvedValue('formatted\n')
    await edit('one', 'ONE')
    await saveDoc(PATH, 'typing')
    write('by an agent\n')
    await syncWithDisk(PATH)
    await saveDoc(PATH, 'left')
    expect(onDisk()).toBe('by an agent\n')
  })
})

describe('unsaved text whose file cannot be shown any more', () => {
  const draft: Draft = {
    doc: Text.of(['mine']),
    saved: Text.of(['base']),
    savedFormat: LF,
    format: LF,
    version: 'old'
  }

  it('of a diff opens as a plain file', async () => {
    vi.spyOn(ipc, 'gitFileVersions').mockRejectedValue(new Error('Binary files have no text diff'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    useEditor.getState().openDiff('/p', 'a.ts')
    restoreDraft(`diff:${PATH}`, draft)
    await openDrafts()
    const tabs = useEditor.getState().groups.flatMap((group) => group.tabs)
    expect(tabs.map(({ kind, id }) => [kind, id])).toEqual([['file', PATH]])
    expect(await text()).toBe('mine')
    expect(isDirty()).toBe(true)
  })

  it('stays editable and says so when the file grew too large', async () => {
    special = { type: 'start', size: 60_000_000, text: BASE, format: LF, version: 'start' }
    useEditor.getState().openFile(PATH)
    restoreDraft(PATH, draft)
    await openDrafts()
    const slot = await open()
    expect(slot.state.doc.toString()).toBe('mine')
    expect(slot.state.readOnly).toBe(false)
    expect(change()?.kind).toBe('tooLarge')
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE)
    expect(change()?.saves).toBe(1)
  })
})

describe('a file shown in a Peek', () => {
  const OTHER = '/p/b.ts'
  const gone = vi.fn()
  let peekId = 0

  const removeTab = (path: string) => {
    const { groups, removeTabs } = useEditor.getState()
    removeTabs(groups.map((group) => ({ groupId: group.id, tabId: path })))
  }
  const tabPaths = () => useEditor.getState().groups.flatMap((group) => group.tabs.map((tab) => tab.id))

  const peek = async (path = PATH) => {
    const slot = await loadBuffer(path, openPeekGroup(++peekId, path, gone), 13, false)
    if (!slot) throw new Error('not open')
    return slot
  }

  type Slot = Awaited<ReturnType<typeof peek>>

  // A real view needs a page; this one runs the same listeners.
  const show = (slot: Slot) => {
    const view = {
      state: slot.state,
      dispatch: (spec: TransactionSpec) => {
        const transaction = view.state.update(spec)
        const update = {
          view,
          startState: view.state,
          state: transaction.state,
          changes: transaction.changes,
          docChanged: transaction.docChanged,
          selectionSet: false,
          transactions: [transaction]
        }
        view.state = transaction.state
        for (const listener of transaction.state.facet(EditorView.updateListener)) listener(update as never)
      }
    }
    slot.view = view as never
    return view
  }

  const typeInPeek = async () => {
    const slot = await peek()
    show(slot).dispatch({ changes: { from: 0, to: 3, insert: 'ONE' } })
    return slot
  }

  const hide = (slot: Slot) => {
    if (slot.view) slot.state = slot.view.state
    slot.view = null
    closePeekGroup(peekId)
  }

  beforeEach(() => {
    for (let id = 1; id <= peekId; id++) closePeekGroup(id)
    gone.mockReset()
    disk.set(OTHER, { text: 'other', format: LF })
    useEditor.getState().openFile(OTHER)
  })

  it('gets a tab behind the one in front with the first key', async () => {
    await typeInPeek()
    expect(tabPaths()).toEqual([OTHER, PATH])
    expect(useEditor.getState().activePath).toBe(OTHER)
    expect(isDirty()).toBe(true)
  })

  it('keeps what was typed when the Peek closes before the tab was in front', async () => {
    hide(await typeInPeek())
    expect(await text()).toBe(BASE.replace('one', 'ONE'))
    expect(isDirty()).toBe(true)
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE.replace('one', 'ONE'))
  })

  it('closes with the text the user chose not to save', async () => {
    await typeInPeek()
    removeTab(PATH)
    expect(gone).toHaveBeenCalledOnce()
    expect(await text()).toBe(BASE)
    expect(isDirty()).toBe(false)
    await saveDoc(PATH)
    expect(onDisk()).toBe(BASE)
  })

  it('stays when a tab without edits closes', async () => {
    await open()
    await peek()
    removeTab(PATH)
    expect(gone).not.toHaveBeenCalled()
  })

  it('closes when the file opens again in another encoding', async () => {
    await open()
    await peek()
    reopenAs(PATH, 'latin1')
    expect(gone).toHaveBeenCalledOnce()
    reopenAs(PATH, null)
  })

  it('closes when the file moves, and its unsaved text goes to the new path', async () => {
    await typeInPeek()
    const to = '/p/c.ts'
    disk.set(to, { text: BASE, format: LF })
    disk.delete(PATH)
    followMovedFiles([{ from: PATH, to }])
    expect(gone).toHaveBeenCalledOnce()
    expect(tabPaths()).toEqual([OTHER, to])
    expect(draftOf(to)?.doc.toString()).toBe(BASE.replace('one', 'ONE'))
  })

  it('closes when a file without a tab moves', async () => {
    await peek()
    followMovedFiles([{ from: PATH, to: '/p/c.ts' }])
    expect(gone).toHaveBeenCalledOnce()
    expect(draftOf(PATH)).toBeNull()
  })

  it('does not hide unsaved text that comes back for the file', async () => {
    await peek()
    useEditor.getState().openFile(PATH)
    const saved = Text.of(BASE.split('\n'))
    restoreDraft(PATH, { doc: Text.of(['mine']), saved, savedFormat: LF, format: LF, version: versionOf(PATH) })
    await openDrafts()
    expect(gone).toHaveBeenCalledOnce()
    expect(await text()).toBe('mine')
  })

  it('gets no tab when it changes on disk', async () => {
    const view = show(await peek())
    write(BASE.replace('two', 'TWO'))
    await syncWithDisk(PATH)
    expect(view.state.doc.toString()).toBe(BASE.replace('two', 'TWO'))
    expect(tabPaths()).toEqual([OTHER])
  })

  it('is formatted in a worktree, with the worktree as its project', async () => {
    show(await peek())
    await formatTab(PATH, { isAsked: true })
    expect(formatDocument).toHaveBeenCalledWith('/p', PATH, BASE, true)
  })

  it('is formatted without a tab', async () => {
    formatDocument.mockResolvedValue('formatted\n')
    show(await peek())
    await formatTab(PATH)
    expect(draftOf(PATH)?.doc.toString()).toBe('formatted\n')
    expect(tabPaths()).toEqual([OTHER, PATH])
  })
})
