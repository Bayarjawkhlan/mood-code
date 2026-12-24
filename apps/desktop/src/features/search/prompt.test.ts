import { expect, it } from 'vitest'
import type { SearchFile } from '@/lib/ipc'
import { buildAsk } from './prompt'

const file = (path: string, count: number): SearchFile => ({
  path: `/p/${path}`,
  version: 'v',
  count,
  matches: Array.from({ length: count }, (_, index) => ({
    line: index + 1,
    column: 0,
    length: 3,
    before: 'a `',
    text: 'foo',
    after: '` b'
  }))
})

const options = { matchCase: true, wholeWord: false, isRegex: true, preserveCase: false }

it('names the search, the files and only the ticked matches', () => {
  const files = [file('src/a.ts', 2), file('b.ts', 1)]
  const ticks = { '/p/src/a.ts': { version: 'v', off: [0] }, '/p/b.ts': { version: 'v', off: 'all' as const } }
  const ask = buildAsk('/p', { query: 'fo+', replacement: 'bar', options, showReplace: true, files, ticks })
  expect(ask).toContain(
    'I searched this project for `fo+` (regular expression, match case) and picked 1 matches in 1 files.'
  )
  expect(ask).toContain('replacing it with `bar`')
  expect(ask).toContain('- src/a.ts\n  - 2: `` a `foo` b ``')
  expect(ask).not.toContain('b.ts')
})

it('counts what does not fit', () => {
  const files = Array.from({ length: 70 }, (_, index) => file(`f${index}`, 5))
  const ask = buildAsk('/p', { query: 'x', replacement: '', options, showReplace: false, files, ticks: {} })
  expect(ask).toContain('- and 10 more files')
  expect(ask).toContain('  - and 5 more in this file')
  expect(ask).not.toContain('I had thought')
})
