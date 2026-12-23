import { expect, it } from 'vitest'
import { nearestFirst } from './focus-keeper'

it('goes on to what came after, and back only when nothing did', () => {
  expect(nearestFirst(['a', 'b', 'c', 'd'], 'b')).toEqual(['c', 'd', 'a'])
  expect(nearestFirst(['a', 'b', 'c'], 'c')).toEqual(['b', 'a'])
  expect(nearestFirst(['a'], 'z')).toEqual([])
})
