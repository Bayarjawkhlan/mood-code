import { i18n } from '@lingui/core'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FormatterRoute } from '@/lib/ipc'

let route: FormatterRoute = { source: 'none' }
const formatText = vi.fn(() => Promise.resolve('formatted'))
vi.mock('@/lib/ipc', () => ({
  ipc: { formatResolve: () => Promise.resolve(route), formatText, prettierConfig: () => Promise.resolve({}) }
}))
const toast = { info: vi.fn(), warning: vi.fn(), error: vi.fn() }
vi.mock('sonner', () => ({ toast }))
vi.mock('@/features/plugins/store', () => ({ usePlugins: { getState: () => ({ installed: [] }) } }))
vi.mock('@/features/plugins/filter', () => ({ leftOutFormatterPlugins: () => [] }))
vi.mock('@/features/settings/store', () => ({ useSettings: { getState: () => ({}) } }))

const { formatDocument } = await import('./utils')

i18n.loadAndActivate({ locale: 'en', messages: {} })

beforeEach(() => {
  vi.clearAllMocks()
  route = { source: 'none' }
})

it('says why nothing happened only when the user asked', async () => {
  expect(await formatDocument('/p', '/p/a.xyz', 'x')).toBeNull()
  expect(toast.info).not.toHaveBeenCalled()
  await formatDocument('/p', '/p/a.xyz', 'x', true)
  expect(toast.info).toHaveBeenCalledOnce()
})

it('reports a missing project formatter once per project on save, and each time it is asked for', async () => {
  route = { source: 'notInstalled', name: 'Oxfmt' }
  await formatDocument('/p', '/p/a.ts', 'x')
  await formatDocument('/p', '/p/b.ts', 'x')
  expect(toast.warning).toHaveBeenCalledOnce()
  await formatDocument('/p', '/p/b.ts', 'x', true)
  expect(toast.warning).toHaveBeenCalledTimes(2)
})

it('leaves a file outside every project alone on save, unless the user wrote a formatter for it', async () => {
  route = { source: 'builtin', tool: 'prettier' }
  expect(await formatDocument(null, '/notes/a.ts', 'const a = 1')).toBeNull()
  expect(await formatDocument(null, '/notes/a.ts', 'const a = 1', true)).toBe('const a = 1;\n')
  route = { source: 'custom', name: 'Mine' }
  expect(await formatDocument(null, '/notes/a.ts', 'x')).toBe('formatted')
})
