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
vi.mock('@/features/workspace/utils', () => ({ projectRootOf: () => '/p' }))
const showError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: showError, info: () => undefined } }))

const { ipc } = await import('@/lib/ipc')
const { useEditor } = await import('./store')
const { loadBuffer, setFormat } = await import('./buffers')
const { flushEditor, restoreEditor, unkeptTabs } = await import('./session')

const onDisk = new Map<string, EditorDraft>()
const steps: Array<string> = []
let failure: Error | null = null

vi.spyOn(ipc, 'editorStateLoad').mockResolvedValue({ session: null, drafts: [] })
vi.spyOn(ipc, 'editorSessionSave').mockResolvedValue()
vi.spyOn(ipc, 'onEditorFlush').mockResolvedValue(() => undefined)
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
await restoreEditor()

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
