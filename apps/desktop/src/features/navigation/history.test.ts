import { ChangeSet, Text } from '@codemirror/state'
import { expect, test } from 'vitest'
import { NO_PLACES, edited, stepped, visited, withPaths } from './history'
import type { PlaceHistory } from './history'

const at = (path: string, line: number) => ({ path, line, column: 0 })
const through = (...places: Array<[string, number]>) =>
  places.reduce((history, [path, line]) => visited(history, at(path, line)), NO_PLACES)
const lines = ({ places, at: index }: PlaceHistory) => [
  places.map(({ path, line }) => `${path}${line}`).join(' '),
  index
]

test('a jump is a new place, a small move is not', () => {
  expect(lines(through(['a', 1], ['a', 5], ['a', 11], ['a', 40], ['b', 40]))).toEqual(['a11 a40 b40', 2])
})

test('going back and forward, then elsewhere', () => {
  const history = through(['a', 1], ['a', 40], ['b', 3])
  const back = stepped(history, -1, 'b')
  expect(back && lines(back)).toEqual(['a1 a40 b3', 1])
  if (!back) throw new Error('no place')
  // Arriving moves the cursor there, which must not count as a new place.
  const arrived = visited(back, at('a', 40))
  expect(lines(arrived)).toEqual(['a1 a40 b3', 1])
  expect(stepped(arrived, 1, 'a')?.at).toBe(2)
  expect(lines(visited(arrived, at('c', 1)))).toEqual(['a1 a40 c1', 2])
  expect(stepped(through(['a', 1]), -1, 'a')).toBeNull()
  expect(stepped(history, 1, 'b')).toBeNull()
})

test('from a diff or an empty panel, back returns to the last place in a file', () => {
  expect(stepped(through(['a', 1], ['b', 3]), -1, null)?.at).toBe(1)
})

test('places move with the text', () => {
  const before = Text.of(['one', 'two', 'three'])
  const changes = ChangeSet.of({ from: 0, insert: 'new\nlines\n' }, before.length)
  const history = edited(through(['b', 9], ['a', 3]), 'a', before, changes.apply(before), changes)
  expect(lines(history)).toEqual(['b9 a5', 1])
})

test('renamed files keep their places, deleted ones lose them', () => {
  const history = through(['a', 1], ['b', 1], ['c', 1], ['a', 3])
  expect(lines(withPaths(history, (path) => (path === 'b' ? 'z' : path)))).toEqual(['a1 z1 c1 a3', 3])
  expect(lines(withPaths(history, (path) => (path === 'b' || path === 'c' ? null : path)))).toEqual(['a3', 0])
  expect(lines(withPaths(history, () => null))).toEqual(['', -1])
})

test('only the last places are kept', () => {
  const history = through(...Array.from({ length: 80 }, (_, index): [string, number] => [`f${index}-`, 1]))
  expect(history.places.length).toBe(60)
  expect(history.at).toBe(59)
})
