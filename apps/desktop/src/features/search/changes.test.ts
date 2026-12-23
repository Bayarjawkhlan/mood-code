import '@/lib/page-stub'
import { i18n } from '@lingui/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditReport, PreparedEdits, SearchFile } from '@/lib/ipc'

i18n.loadAndActivate({ locale: 'en', messages: {} })

const label = { kind: 'rename', from: 'a', to: 'b' } as const
const toastError = vi.fn()
const editsApply = vi.fn((_root: string, _label: unknown, files: PreparedEdits['edits']): Promise<EditReport> =>
  Promise.resolve({
    id: 'e1',
    written: files.map(({ path, edits }) => ({ path, version: 'w', changes: edits.length })),
    open: [],
    left: [],
    moved: [],
    created: [],
    deleted: []
  })
)

vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('@/lib/ipc', () => ({ ipc: { editsApply } }))
vi.mock('@/features/editor/buffers', () => ({ focusDoc: () => {}, unsavedTexts: () => [] }))
vi.mock('@/features/editor/store', () => ({ useEditor: { getState: () => ({ activePath: null, groups: [] }) } }))
vi.mock('@/features/files/moves', () => ({ followMoves: () => {} }))
vi.mock('@/features/shell/store', () => ({ useLayout: { getState: () => ({ showRightSidebar: () => {} }) } }))
vi.mock('./utils', () => ({
  applyOpenEdits: () => [],
  forget: () => Promise.resolve(),
  refreshAfter: () => Promise.resolve(),
  unsavedIn: () => []
}))

const { applyChanges, canApply, showChanges } = await import('./changes')
const { withFilesTicked, withMatchTicked } = await import('./results')
const { useSearch } = await import('./store')

const file = (path: string, extra: Partial<SearchFile> = {}): SearchFile => ({
  path,
  version: 'v',
  count: 2,
  matches: [],
  ...extra
})
const edits = [
  { from: 0, to: 1, insert: 'x' },
  { from: 4, to: 5, insert: 'y' }
]
const show = (...files: Array<SearchFile>) =>
  showChanges('/p', label, {
    files,
    edits: files.filter(({ locked }) => !locked).map(({ path }) => ({ path, version: 'v', edits })),
    ops: [],
    refused: []
  })
const plan = () => {
  const { changes } = useSearch.getState()
  if (!changes) throw new Error('nothing shown')
  return changes
}
const written = () => editsApply.mock.lastCall?.[2]

describe('a change that waits for a yes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSearch.setState({ changes: null, report: null })
  })

  it('writes what is ticked and names what may not change', async () => {
    show(file('/p/a'), file('/p/b'), file('/o/c', { locked: { type: 'outside' } }))
    useSearch.setState({ changes: { ...plan(), ticks: withMatchTicked(file('/p/b'), 0, {}, false) } })
    await applyChanges()
    expect(written()?.map(({ path, edits: own }) => [path, own.length])).toEqual([
      ['/p/a', 2],
      ['/p/b', 1]
    ])
    const { report, changes } = useSearch.getState()
    expect(changes).toBeNull()
    expect(report?.kind === 'changed' && report.report.left).toEqual([{ path: '/o/c', reason: { type: 'outside' } }])
  })

  it('leaves a file with a caution alone until it is ticked', async () => {
    const generated = file('/p/gen', { caution: 'generated' })
    show(generated)
    expect(canApply(plan())).toBe(false)
    await applyChanges()
    expect(editsApply).not.toHaveBeenCalled()
    useSearch.setState({ changes: { ...plan(), ticks: withFilesTicked([generated], {}, true) } })
    await applyChanges()
    expect(written()).toHaveLength(1)
  })

  it('is refused as a whole when one of its file steps cannot be done', () => {
    show(file('/p/a'))
    const { prepared } = plan()
    const refused = [{ path: '/p/x', reason: { type: 'exists' } as const }]
    expect(canApply({ ...plan(), prepared: { ...prepared, refused } })).toBe(false)
  })

  it('stays open when writing fails', async () => {
    show(file('/p/a'))
    editsApply.mockRejectedValueOnce(new Error('disk full'))
    await applyChanges()
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(plan().isWriting).toBe(false)
  })
})
