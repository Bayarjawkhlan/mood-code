import '@/lib/page-stub'
import { afterEach, expect, it, vi } from 'vitest'
import { stagePaths } from '@/features/git/utils'
import { ipc } from '@/lib/ipc'
import type { GitConflictFile } from '@/lib/ipc'

vi.mock('@/features/git/utils', async (load) => ({ ...(await load<object>()), stagePaths: vi.fn() }))

vi.spyOn(ipc, 'homeDir').mockResolvedValue('/Users/me')
// The editor asks for the home folder as it loads.
const { markSolved } = await import('./solving')

afterEach(() => vi.clearAllMocks())

it('stages a file as solved only when no marker can be left in it', async () => {
  const mark = async (over: Partial<GitConflictFile>) => {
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
    vi.spyOn(ipc, 'gitConflicts').mockResolvedValue({ sides, files: [{ ...file, ...over }] })
    await markSolved('/p', '/p/a.txt')
    return vi.mocked(stagePaths).mock.calls.length
  }
  expect(await mark({ count: null })).toBe(0)
  expect(await mark({ hasMarkers: true })).toBe(0)
  expect(await mark({ count: 1, hasMarkers: true })).toBe(0)
  expect(await mark({})).toBe(1)
})
