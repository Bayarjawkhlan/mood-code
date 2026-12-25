import '@/lib/page-stub'
import { afterEach, expect, it, vi } from 'vitest'
import { stagePaths } from '@/features/git/utils'
import { ipc } from '@/lib/ipc'
import type { GitConflictFile } from '@/lib/ipc'

vi.mock('@/features/git/utils', async (load) => ({ ...(await load<object>()), stagePaths: vi.fn() }))

vi.spyOn(ipc, 'homeDir').mockResolvedValue('/Users/me')
// The editor asks for the home folder as it loads.
const { markAllSolved, markSolved } = await import('./solving')

afterEach(() => vi.clearAllMocks())

const file = {
  path: 'a.txt',
  kind: 'bothChanged' as const,
  markerSize: 7,
  count: 0,
  hasMarkers: false,
  isBinary: false,
  isOnDisk: true
}
const sides = { ours: 'main', theirs: 'side' }

it('stages a file as solved only when no marker can be left in it', async () => {
  const mark = async (over: Partial<GitConflictFile>) => {
    vi.spyOn(ipc, 'gitConflicts').mockResolvedValue({ sides, files: [{ ...file, ...over }] })
    await markSolved('/p', '/p/a.txt')
    return vi.mocked(stagePaths).mock.calls.length
  }
  expect(await mark({ count: null })).toBe(0)
  expect(await mark({ hasMarkers: true })).toBe(0)
  expect(await mark({ count: 1, hasMarkers: true })).toBe(0)
  expect(await mark({})).toBe(1)
})

it('stages all solved files at once, and leaves out one that still has a marker', async () => {
  const files = [file, { ...file, path: 'b.txt', hasMarkers: true }, { ...file, path: 'c.txt' }]
  vi.spyOn(ipc, 'gitConflicts').mockResolvedValue({ sides, files })
  const stage = vi.spyOn(ipc, 'gitStage').mockResolvedValue()
  await Promise.all([markAllSolved('/p'), markAllSolved('/p')])
  expect(stage.mock.calls).toEqual([['/p', ['a.txt', 'c.txt']]])
})
