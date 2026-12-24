import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorTab } from './types'

const saved: Array<string> = []
vi.mock('./buffers', () => ({
  formatTab: () => Promise.resolve(),
  saveAnyway: () => Promise.resolve(),
  saveTab: (tab: EditorTab) => {
    saved.push(tab.id)
    useEditor.getState().setDirty(tab.id, false)
    return Promise.resolve()
  }
}))
vi.mock('@/features/excerpts/views', () => ({ fileAtCursor: () => null }))
vi.mock('@/features/excerpts/save', () => ({ saveFiles: () => Promise.resolve() }))

const { ipc } = await import('@/lib/ipc')
vi.spyOn(ipc, 'homeDir').mockResolvedValue('/Users/me')
const { useSettings } = await import('@/features/settings/store')
const { useEditor } = await import('./store')
const { closeAll, closeTab } = await import('./utils')

const PATH = '/p/a.ts'
const ref = () => ({ groupId: useEditor.getState().focusedGroupId, tabId: PATH })

beforeEach(() => {
  saved.length = 0
  useEditor.setState({ closing: null, diskChanges: {} })
  useEditor.getState().openFile(PATH)
  useEditor.getState().setDirty(PATH, true)
  useSettings.setState({ autoSave: 'delay' })
})

describe('closing with auto save on', () => {
  it('saves without a question', () => {
    closeTab(ref())
    expect(saved).toEqual([PATH])
    expect(useEditor.getState().closing).toBeNull()
  })

  it.each(['gone', 'changed', 'unreadable'] as const)('asks while the file on disk is %s', (kind) => {
    const change = { kind, author: null, canMerge: false, isComparing: false, saves: 0 }
    useEditor.getState().setDiskChange(PATH, change)
    closeTab(ref())
    expect(saved).toEqual([])
    expect(useEditor.getState().closing?.unsaved.map((tab) => tab.id)).toEqual([PATH])
  })

  it('asks about the changed files only when several close', async () => {
    useEditor.getState().openFile('/p/b.ts')
    useEditor.getState().setDirty('/p/b.ts', true)
    useEditor
      .getState()
      .setDiskChange(PATH, { kind: 'gone', author: null, canMerge: false, isComparing: false, saves: 0 })
    closeAll(ref().groupId)
    expect(saved).toEqual(['/p/b.ts'])
    await vi.waitFor(() => expect(useEditor.getState().closing?.targets).toEqual([ref()]))
  })
})
