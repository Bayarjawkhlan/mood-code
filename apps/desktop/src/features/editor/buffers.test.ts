import '@/lib/page-stub'
import { Text } from '@codemirror/state'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpectedFile, FileRead, FileWrite, TextFormat } from '@/lib/ipc'

const disk = new Map<string, { text: string; format: TextFormat }>()
const LF: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }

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
vi.mock('@/features/workspace/utils', () => ({ projectRootOf: () => '/p' }))

const { useEditor } = await import('./store')
const {
  draftOf,
  editUnsavedText,
  keepMine,
  loadBuffer,
  mergeBoth,
  openDrafts,
  restoreDraft,
  saveDoc,
  syncWithDisk,
  takeTheirs,
  unsavedTexts
} = await import('./buffers')

const PATH = '/p/a.ts'
const BASE = 'one\ntwo\nthree\nfour\nfive\n'

const write = (text: string, format = LF) => disk.set(PATH, { text, format })
const onDisk = () => disk.get(PATH)?.text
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

beforeEach(() => {
  vi.useRealTimers()
  formatDocument.mockResolvedValue(null)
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
