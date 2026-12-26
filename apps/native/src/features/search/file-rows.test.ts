import { describe, expect, it } from 'vitest'

import { fileRows, shortBefore } from '@/features/search/file-rows'

const match = (line: number) => ({ line, column: 2, length: 3, before: '', text: 'foo', after: '' })

describe('fileRows', () => {
  const files = [
    { path: 'a.ts', count: 5, matches: [match(1), match(9)] },
    { path: 'b.ts', count: 1, matches: [match(4)] }
  ]

  it('puts the matches under their file and says how many are not listed', () => {
    expect(fileRows(files, new Set()).map(({ id }) => id)).toEqual([
      'a.ts',
      'a.ts:1:2',
      'a.ts:9:2',
      'a.ts:rest',
      'b.ts',
      'b.ts:4:2'
    ])
  })

  it('keeps only the name of a folded file', () => {
    expect(fileRows(files, new Set(['a.ts'])).map(({ id }) => id)).toEqual(['a.ts', 'b.ts', 'b.ts:4:2'])
  })
})

describe('shortBefore', () => {
  it('drops the indent and keeps the end of a long line', () => {
    expect(shortBefore('    const ')).toBe('const ')
    expect(shortBefore(`${'x'.repeat(80)} = `)).toBe(`…${'x'.repeat(33)} = `)
  })
})
