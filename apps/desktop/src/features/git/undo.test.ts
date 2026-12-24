import '@/lib/page-stub'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/lib/ipc'
import { useGit } from './store'
import { offerUndo, undoLast } from './undo'
import { discardPaths } from './utils'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

beforeEach(async () => {
  for (let count = 0; count < 25; count++) await undoLast()
  vi.clearAllMocks()
})

const answers = (...given: ReadonlyArray<boolean | Error>) => {
  const left = [...given]
  return vi.fn(() => {
    const next = left.shift() ?? true
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
}

describe('undoing a discard', () => {
  it('stays until everything is back', async () => {
    const undo = answers(false, new Error('no Git'), true)
    offerUndo('Discarded', undo)
    for (let count = 0; count < 5; count++) await undoLast()
    expect(undo).toHaveBeenCalledTimes(3)
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('lets earlier ones through when the last is refused', async () => {
    const [first, last] = [answers(true), answers(false, false, true)]
    offerUndo('first', first)
    offerUndo('last', last)
    await undoLast()
    await undoLast()
    expect([first.mock.calls.length, last.mock.calls.length]).toEqual([1, 1])
    await undoLast()
    await undoLast()
    expect(last).toHaveBeenCalledTimes(3)
  })

  it('runs once for two quick clicks', async () => {
    const undo = answers(true)
    offerUndo('Discarded', undo)
    await Promise.all([undoLast(), undoLast()])
    expect(undo).toHaveBeenCalledTimes(1)
  })

  it('offers the files that stayed discarded when discarding stopped', async () => {
    vi.spyOn(useGit.getState(), 'refresh').mockResolvedValue()
    const items = [{ path: 'src/a.txt', before: null, after: null }]
    vi.spyOn(ipc, 'gitDiscard').mockResolvedValue({ items, problem: 'no space' })
    const undo = vi.spyOn(ipc, 'gitDiscardUndo').mockResolvedValue([])
    await discardPaths('/p', ['src/a.txt', 'b.txt'])
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), { description: 'no space' })
    expect(vi.mocked(toast.success).mock.calls[0]?.[0]).toContain('src/a.txt')
    await undoLast()
    expect(undo).toHaveBeenCalledWith('/p', items)
  })
})
