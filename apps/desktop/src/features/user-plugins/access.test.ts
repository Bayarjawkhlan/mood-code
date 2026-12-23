import { expect, it, vi } from 'vitest'
import type { PluginCommandLine } from '@/lib/ipc'
import { accessSections, byCare, capNames, commandNote, isPast, newFirst, runsPluginFile } from './access'

// `lib/i18n` sets the page's language when it loads.
vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))

const command = (changes: Partial<PluginCommandLine> = {}): PluginCommandLine => ({
  kind: 'programs',
  id: 'p',
  title: null,
  line: 'python3',
  allowArgs: false,
  allowStdin: false,
  runsAnyCode: false,
  isNew: false,
  ...changes
})

it('shows commands before permissions and hosts, and only what is asked for', () => {
  const all = { permissions: ['workspace:read' as const], network: ['example.com'] }
  expect(accessSections(all, [command()])).toEqual(['commands', 'permissions', 'hosts'])
  expect(accessSections({ permissions: [], network: ['example.com'] }, [])).toEqual(['hosts'])
  expect(accessSections({ permissions: [], network: [] }, [])).toEqual([])
})

it('caps a long list of names and counts the rest', () => {
  const names = Array.from({ length: 50 }, (_, index) => `name ${index}`)
  expect(capNames(names)).toEqual({ shown: names.slice(0, 8), more: 42 })
  expect(capNames(['a'])).toEqual({ shown: ['a'], more: 0 })
})

it('puts what is new first and keeps the order otherwise', () => {
  expect(newFirst([1, 2, 3, 4], (item) => item % 2 === 0)).toEqual([2, 4, 1, 3])
})

it('says in words what the plugin can add to a command', () => {
  expect(commandNote(command())).toBeNull()
  expect(commandNote(command({ allowArgs: true }))?.message).toContain('add any arguments')
  expect(commandNote(command({ allowStdin: true }))?.message).toBe('The plugin can send it any input.')
  const both = commandNote(command({ allowArgs: true, allowStdin: true }))?.message
  expect(both).toBe('The plugin can send it any input and add any arguments.')
})

it('puts commands that can run any code first, then the new ones', () => {
  const commands = [
    command({ id: 'old' }),
    command({ id: 'new', isNew: true }),
    command({ id: 'any', runsAnyCode: true }),
    command({ id: 'any-new', runsAnyCode: true, isNew: true })
  ]
  expect(byCare(commands).map(({ id }) => id)).toEqual(['any-new', 'any', 'new', 'old'])
})

it('knows a command that runs a file of the plugin', () => {
  expect(runsPluginFile(command({ line: 'node {plugin}/run.mjs' }))).toBe(true)
  expect(runsPluginFile(command({ line: "'{plugin}/my run.sh'" }))).toBe(true)
  expect(runsPluginFile(command({ line: 'node run.mjs' }))).toBe(false)
})

it('counts the end as seen when a jump to the bottom went past it', () => {
  expect(isPast(900, 600)).toBe(false)
  expect(isPast(600.4, 600)).toBe(true)
  expect(isPast(-200, 600)).toBe(true)
})
