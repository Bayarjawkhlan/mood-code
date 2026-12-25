import { expect, it } from 'vitest'
import { endOf, nextWord, restOf, startOf } from './suggestion'

it('keeps the rest while the same letters are typed', () => {
  expect(restOf('return a + b', 'ret')).toBe('urn a + b')
  expect(restOf('return a + b', 'rex')).toBeNull()
  expect(restOf('ab', 'ab')).toBeNull()
  expect(restOf('ab', 'abc')).toBeNull()
})

it('leaves out the bracket the editor closed by itself', () => {
  expect(restOf('(a, b)', '(', ')')).toBe('a, b')
  expect(restOf('(a) {\n}', '(', ')')).toBeNull()
  expect(restOf('()', '(', ')')).toBeNull()
})

it.each([
  ['foo.bar()', 'foo'],
  ['.bar()', '.'],
  ['  größe = 1', '  größe'],
  ['\n    return x', '\n    return'],
  ['=> {', '=>'],
  ['$el_1 x', '$el_1'],
  ['😀😀 x', '😀😀'],
  ['  \n', '  \n']
])('takes the next word of %j', (text, word) => {
  expect(nextWord(text)).toBe(word)
})

it('cuts the text without splitting a pair of surrogates', () => {
  expect(endOf('abcdef', 3)).toBe('def')
  expect(endOf('abc', 3)).toBe('abc')
  expect(endOf('a😀bc', 3)).toBe('bc')
  expect(endOf('a😀bc', 4)).toBe('😀bc')
  expect(startOf('abcdef', 3)).toBe('abc')
  expect(startOf('ab😀c', 3)).toBe('ab')
  expect(startOf('ab😀c', 4)).toBe('ab😀')
})

it('cuts at a line, so no half of a secret is left without its name', () => {
  expect(endOf('password: "horse"\nnext', 10)).toBe('next')
  expect(endOf('one\ntwo', 3)).toBe('two')
  expect(startOf('next\npassword: "horse"', 10)).toBe('next')
  expect(startOf('one\ntwo', 3)).toBe('one')
})
