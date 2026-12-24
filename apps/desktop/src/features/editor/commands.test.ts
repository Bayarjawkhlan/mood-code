import '@/lib/page-stub'
import { beforeEach, expect, it, vi } from 'vitest'

const formatTab = vi.fn()
const saveTab = vi.fn()
vi.mock('./buffers', () => ({ docIdOf: () => null, formatTab, saveTab }))
const saveFiles = vi.fn()
vi.mock('@/features/excerpts/save', () => ({ saveFiles }))
vi.mock('@/features/excerpts/views', () => ({ fileAtCursor: () => ({ id: '/p/at.ts', path: '/p/at.ts' }) }))
vi.mock('@/features/navigation/peek', () => ({ closePeekAround: () => false }))
const copyToClipboard = vi.fn()
vi.mock('@/features/sidebar/utils', () => ({ copyToClipboard }))
const revealInFinder = vi.fn()
vi.mock('@/features/files/utils', () => ({ revealInFinder }))

const { ipc } = await import('@/lib/ipc')
vi.spyOn(ipc, 'homeDir').mockResolvedValue('/Users/me')
const { useShortcuts } = await import('@/features/shortcuts/store')
const { useEditor } = await import('./store')
const { useStatus } = await import('./status')
await import('./utils')

const OUTER = '/p/outer.ts'
const PEEKED = '/p/peeked.ts'

const run = (id: string, peekPath: string | null) => {
  const host = peekPath === null ? null : { dataset: { peekPath } }
  const target = { closest: () => host } as unknown as Element
  useShortcuts.getState().commands[id]?.run({ target, navigate: vi.fn() })
}

beforeEach(() => {
  vi.clearAllMocks()
  useEditor.getState().openFile(OUTER)
})

it.each([
  ['editor.save', saveTab],
  ['editor.format', formatTab],
  ['editor.copyPath', copyToClipboard],
  ['editor.copyRelativePath', copyToClipboard],
  ['editor.revealInFinder', revealInFinder]
])('%s takes the file of the Peek with the focus', (id, action) => {
  const fileOf = () => JSON.stringify(action.mock.lastCall)
  run(id, PEEKED)
  expect(fileOf()).toContain(PEEKED)
  run(id, null)
  expect(fileOf()).toContain(OUTER)
})

it('opens no menu of the bottom line from a Peek, which it says nothing about', () => {
  run('editor.status.language', PEEKED)
  expect(useStatus.getState().open).toBeNull()
  run('editor.status.language', null)
  expect(useStatus.getState().open).toMatchObject({ menu: 'language' })
})

it('saves all files of an excerpts tab and copies the path at its cursor', () => {
  useEditor.getState().openTab({ kind: 'excerpts', id: 'x', name: 'Search: x', files: [OUTER, PEEKED] })
  run('editor.save', null)
  expect(saveFiles).toHaveBeenCalledWith([OUTER, PEEKED])
  run('editor.copyPath', null)
  expect(copyToClipboard).toHaveBeenCalledWith('/p/at.ts', expect.anything())
})
