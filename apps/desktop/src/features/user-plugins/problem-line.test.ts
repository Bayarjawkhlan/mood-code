import { expect, it } from 'vitest'
import { problemLine } from './problem-line'

it('drops the final period only when a count of more problems follows', () => {
  const first = { path: 'manifestVersion', message: 'Must be 1.' }
  expect(problemLine([first, first])).toBe('manifestVersion: Must be 1')
  expect(problemLine([first])).toBe('manifestVersion: Must be 1.')
  expect(problemLine([{ path: '', message: 'It ends with …' }, first])).toBe('It ends with …')
  expect(problemLine([{ path: '', message: 'Wait...' }, first])).toBe('Wait...')
  expect(problemLine([])).toBe('')
})
