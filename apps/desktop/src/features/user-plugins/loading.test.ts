import { expect, it, vi } from 'vitest'
import { markTool } from './loading'

const seen: Array<string> = []
vi.mock('@/lib/ipc', () => ({
  ipc: {
    userPluginToolLoading: async (id: string, tool: string, isLoading: boolean) => {
      // The first call is the slowest, so only the queue keeps the order.
      await new Promise((resolve) => setTimeout(resolve, isLoading && seen.length === 0 ? 20 : 1))
      seen.push(`${id}/${tool} ${String(isLoading)}`)
      if (tool === 'fails') throw new Error('disk full')
    }
  }
}))

it('keeps the order of the marks, so a reload leaves the new page marked', async () => {
  void markTool('one', 'main', true)
  void markTool('one', 'main', false)
  await markTool('one', 'main', true)
  expect(seen).toEqual(['one/main true', 'one/main false', 'one/main true'])
})

it('goes on after a mark that could not be written', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await expect(markTool('one', 'fails', true)).resolves.toBeUndefined()
  await markTool('one', 'main', false)
  expect(seen.at(-1)).toBe('one/main false')
  expect(log).toHaveBeenCalledOnce()
})
