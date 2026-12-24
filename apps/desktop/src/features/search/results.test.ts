import { describe, expect, it } from 'vitest'
import type { SearchFile } from '@/lib/ipc'
import {
  buildRows,
  picksOf,
  sortedFiles,
  splitGlobs,
  tickState,
  tickedIn,
  withFilesTicked,
  withMatchTicked,
  withRefreshed
} from './results'

const file = (path: string, count = 2, more: Partial<SearchFile> = {}): SearchFile => ({
  path: `/p/${path}`,
  version: 'v1',
  count,
  matches: Array.from({ length: count }, (_, index) => ({
    line: index + 1,
    column: 0,
    length: 1,
    before: '',
    text: 'a',
    after: ''
  })),
  ...more
})

describe('ticks', () => {
  it('starts with everything ticked but files nobody writes by hand and files that may not change', () => {
    expect(tickedIn(file('a'), {})).toBe(2)
    expect(tickedIn(file('a', 2, { caution: 'lockFile' }), {})).toBe(0)
    const locked = file('b', 2, { locked: { type: 'readOnly' } })
    expect(picksOf([locked], withFilesTicked([locked], {}, true))).toEqual([])
  })

  it('unticks single matches and says when a file is partly ticked', () => {
    const one = file('a', 3)
    const ticks = withMatchTicked(one, 1, {}, false)
    expect(tickState([one], ticks)).toBe('some')
    expect(picksOf([one], ticks)).toEqual([{ path: '/p/a', version: 'v1', skip: [1] }])
    const none = [0, 2].reduce((all, index) => withMatchTicked(one, index, all, false), ticks)
    expect(tickState([one], none)).toBe('off')
    expect(picksOf([one], none)).toEqual([])
    expect(tickedIn(one, withMatchTicked(one, 2, none, true))).toBe(1)
  })

  it('leaves a partly ticked file out once it changed, since its matches moved', () => {
    const ticks = withMatchTicked(file('a', 3), 1, {}, false)
    expect(tickedIn(file('a', 3, { version: 'v2' }), ticks)).toBe(0)
    expect(tickedIn(file('a', 3, { version: 'v2' }), {})).toBe(3)
  })
})

describe('rows', () => {
  const files = sortedFiles([
    file('b.ts', 1),
    file('src/deep/x/a.ts', 1),
    file('src/deep/x/B.ts', 1),
    file('a/c.ts', 1)
  ])

  it('lists files with their matches', () => {
    const rows = buildRows('/p', files, 'list', new Set(['/p/b.ts']))
    expect(rows.map((row) => row.id)).toEqual([
      '/p/a/c.ts',
      '/p/a/c.ts:0',
      '/p/src/deep/x/a.ts',
      '/p/src/deep/x/a.ts:0',
      '/p/src/deep/x/B.ts',
      '/p/src/deep/x/B.ts:0',
      '/p/b.ts'
    ])
  })

  it('puts them under folders, a chain of folders in one row', () => {
    const rows = buildRows('/p', files, 'tree', new Set(files.map((item) => item.path)))
    expect(rows.map((row) => (row.kind === 'folder' ? `${row.name} ${row.count}` : `${row.depth} ${row.id}`))).toEqual([
      'a 1',
      '1 /p/a/c.ts',
      'src/deep/x 2',
      '1 /p/src/deep/x/a.ts',
      '1 /p/src/deep/x/B.ts',
      '0 /p/b.ts'
    ])
    expect(buildRows('/p', files, 'tree', new Set(['/p/src/deep/x', '/p/a'])).map((row) => row.id)).toEqual([
      '/p/a',
      '/p/src/deep/x',
      '/p/b.ts',
      '/p/b.ts:0'
    ])
  })
})

it('puts a new look at changed files in their place', () => {
  const before = [file('a'), file('dir/b'), file('c')]
  const next = withRefreshed(before, ['/p/a', '/p/dir', '/p/new'], [file('a', 1), file('new', 1)])
  expect(next.map((item) => `${item.path} ${item.count}`)).toEqual(['/p/c 2', '/p/a 1', '/p/new 1'])
})

it('splits patterns at commas outside braces', () => {
  expect(splitGlobs('src, *.{ts,tsx} ,,docs/**')).toEqual(['src', '*.{ts,tsx}', 'docs/**'])
})
