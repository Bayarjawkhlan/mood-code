import { describe, expect, it } from 'vitest'
import { NO_PROBLEMS, buildRows, fileOf, filterFiles, withFiles } from './list'
import type { Problem } from './types'

const problem = (line: number, message: string, severity: Problem['severity'] = 'error'): Problem => ({
  line,
  column: 0,
  length: 1,
  severity,
  message,
  code: null
})

const file = (path: string, ...problems: Array<Problem>) => fileOf(path, [problems], false)

describe('fileOf', () => {
  it('merges what several tools found, in order and once', () => {
    const merged = fileOf('/p/a.ts', [[problem(9, 'x'), problem(2, 'y', 'warning')], [problem(9, 'x')]], true)
    expect(merged?.problems.map((item) => item.line)).toEqual([2, 9])
    expect(merged).toMatchObject({ errors: 1, warnings: 1, isStale: true })
  })

  it('is nothing without problems', () => {
    expect(fileOf('/p/a.ts', [[], []], false)).toBeNull()
  })
})

describe('withFiles', () => {
  const first = withFiles(NO_PROBLEMS, new Map([['/p/b.ts', file('/p/b.ts', problem(1, 'x'))]]))

  it('adds files in path order and keeps the others as they are', () => {
    const next = withFiles(first, new Map([['/p/a.ts', file('/p/a.ts', problem(1, 'y', 'warning'))]]))
    expect(next.files.map((item) => item.path)).toEqual(['/p/a.ts', '/p/b.ts'])
    expect(next.files[1]).toBe(first.files[0])
    expect(next).toMatchObject({ errors: 1, warnings: 1 })
  })

  it('removes a file whose problems are gone', () => {
    expect(withFiles(first, new Map([['/p/b.ts', null]]))).toBe(NO_PROBLEMS)
  })
})

describe('filterFiles', () => {
  const files = [
    file('/p/cart.ts', problem(1, 'Cannot find name'), problem(2, 'Unused', 'warning')),
    file('/p/order.ts', problem(3, 'Missing cart'))
  ].flatMap((item) => item ?? [])
  const all = { text: '', errors: true, warnings: true }
  const nameOf = (path: string) => path.slice(3)

  it('finds words in the file name and the message', () => {
    expect(filterFiles(files, { ...all, text: 'CART' }, nameOf)).toEqual(files)
    const found = filterFiles(files, { ...all, text: 'cart missing' }, nameOf)
    expect(found.map((item) => item.path)).toEqual(['/p/order.ts'])
  })

  it('leaves out a severity', () => {
    const [cart] = filterFiles(files, { ...all, errors: false }, nameOf)
    expect(cart).toMatchObject({ path: '/p/cart.ts', errors: 0, warnings: 1 })
  })

  it('lists the problems of a file unless it is collapsed', () => {
    expect(buildRows(files, new Set(['/p/cart.ts'])).map((row) => row.kind)).toEqual(['file', 'file', 'problem'])
  })
})
