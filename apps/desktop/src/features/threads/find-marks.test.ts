import '@/lib/test-page'
import { expect, it } from 'vitest'
import { createMarks } from './find-marks'

it('takes away only the marks of the jump that ends', () => {
  const painted: Record<string, ReadonlyArray<string>> = {}
  const marks = createMarks<string>((name, ranges) => (painted[name] = ranges))
  const [left, right, again] = [{}, {}, {}]
  marks.set(left, { all: ['a', 'b'], current: 'a' })
  marks.set(right, { all: ['c'], current: 'c' })
  expect(painted).toEqual({ 'thread-find': ['a', 'b', 'c'], 'thread-find-current': ['a', 'c'] })
  marks.clear(left)
  expect(painted).toEqual({ 'thread-find': ['c'], 'thread-find-current': ['c'] })
  marks.set(again, { all: ['d'], current: null })
  marks.clear(left)
  expect(painted).toEqual({ 'thread-find': ['c', 'd'], 'thread-find-current': ['c'] })
})
