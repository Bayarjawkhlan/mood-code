import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorDraft, FileRead, TextFormat } from '@/lib/ipc'

const LF: TextFormat = { encoding: 'utf8', lineEnding: 'lf' }

vi.mock('@/features/environments/utils', () => ({
  readFileAt: (): Promise<FileRead> => Promise.resolve({ type: 'text', text: 'one\n', format: LF, version: 'v1' }),
  writeFileAt: () => Promise.resolve({ type: 'written', version: 'v2' })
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
vi.mock('@/features/formatter/utils', () => ({ formatDocument: () => Promise.resolve(null) }))
vi.mock('@/features/workspace/project-root', () => ({ mainFolderOf: () => null, projectRootOf: () => '/p' }))
const showError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: showError, info: () => undefined } }))

const { ipc } = await import('@/lib/ipc')
const { useEditor } = await import('./store')
const { followMovedFiles, loadBuffer, loadDiffBuffer, setFormat } = await import('./buffers')
const { flushEditor, restoreEditor, unkeptTabs } = await import('./session')

const onDisk = new Map<string, EditorDraft>()
const steps: Array<string> = []
let failure: Error | null = null

vi.spyOn(ipc, 'editorStateLoad').mockResolvedValue({ session: null, drafts: [] })
vi.spyOn(ipc, 'editorSessionSave').mockResolvedValue()
let flush = () => undefined as void
vi.spyOn(ipc, 'onEditorFlush').mockImplementation((handler) => {
  flush = handler
  return Promise.resolve(() => undefined)
})
vi.spyOn(ipc, 'gitFileVersions').mockResolvedValue({
  original: 'zero\n',
  modified: { text: 'one\n', format: LF, version: 'v1' }
})
vi.spyOn(ipc, 'editorDraftSave').mockImplementation((draft) => {
  if (failure) return Promise.reject(failure)
  onDisk.set(draft.id, draft)
  steps.push(`save ${draft.id}`)
  return Promise.resolve(true)
})
vi.spyOn(ipc, 'editorDraftDrop').mockImplementation((id) => {
  onDisk.delete(id)
  steps.push(`drop ${id}`)
  return Promise.resolve()
})
vi.stubGlobal('window', { addEventListener: () => undefined })
await restoreEditor(() => Promise.resolve())

const PATH = '/p/a.ts'

const openEdited = async () => {
  useEditor.getState().openFile(PATH)
  await loadBuffer(PATH, useEditor.getState().focusedGroupId, 13, false)
  setFormat(PATH, { lineEnding: 'crlf' })
}

beforeEach(async () => {
  failure = null
  const { groups, removeTabs } = useEditor.getState()
  removeTabs(groups.flatMap((group) => group.tabs.map((tab) => ({ groupId: group.id, tabId: tab.id }))))
  await flushEditor()
  onDisk.clear()
  steps.length = 0
  showError.mockClear()
})

describe('a draft that cannot be written', () => {
  it('counts as not kept, is said once, and is tried again', async () => {
    failure = new Error('No space left')
    await openEdited()
    await flushEditor()
    expect(unkeptTabs().map((tab) => tab.id)).toEqual([PATH])
    setFormat(PATH, { encoding: 'utf8Bom' })
    await flushEditor()
    expect(showError).toHaveBeenCalledTimes(1)
    failure = null
    await flushEditor()
    expect(onDisk.has(PATH)).toBe(true)
    expect(unkeptTabs()).toEqual([])
  })
})

describe('a renamed file with unsaved edits', () => {
  const moves = [{ from: PATH, to: '/p/b.ts' }]

  it('has its draft under the new name before the old one goes', async () => {
    await openEdited()
    await flushEditor()
    followMovedFiles(moves)
    await vi.waitFor(() => expect(steps.at(-1)).toBe(`drop ${PATH}`))
    expect(steps.slice(-2)).toEqual(['save /p/b.ts', `drop ${PATH}`])
    expect([...onDisk.keys()]).toEqual(['/p/b.ts'])
  })

  it('does so for a diff tab as well', async () => {
    useEditor.getState().openDiff('/p', 'a.ts')
    await loadDiffBuffer(`diff:${PATH}`, '/p', 'a.ts', PATH)
    setFormat(`diff:${PATH}`, { lineEnding: 'crlf' })
    await flushEditor()
    followMovedFiles(moves)
    await vi.waitFor(() => expect(steps.at(-1)).toBe(`drop diff:${PATH}`))
    expect(steps.slice(-2)).toEqual(['save diff:/p/b.ts', `drop diff:${PATH}`])
    expect(useEditor.getState().dirty['diff:/p/b.ts']).toBe(true)
  })

  it('keeps the old draft while the new one cannot be written', async () => {
    await openEdited()
    await flushEditor()
    failure = new Error('No space left')
    followMovedFiles(moves)
    await flushEditor()
    expect([...onDisk.keys()]).toEqual([PATH])
    failure = null
    await flushEditor()
    await vi.waitFor(() => expect([...onDisk.keys()]).toEqual(['/p/b.ts']))
  })
})

describe('a quit', () => {
  it('hears first that the window writes, then how many files are not kept', async () => {
    const answers: Array<[boolean, number, number]> = []
    vi.spyOn(ipc, 'editorFlushed').mockImplementation((isWriting, unkept) => {
      answers.push([isWriting, unkept, onDisk.size])
      return Promise.resolve()
    })
    await openEdited()
    flush()
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    expect(answers).toEqual([
      [true, 0, 0],
      [false, 0, 1]
    ])
    answers.length = 0
    failure = new Error('No space left')
    setFormat(PATH, { encoding: 'utf8Bom' })
    flush()
    await vi.waitFor(() => expect(answers.at(-1)).toEqual([false, 1, 1]))
  })
})
