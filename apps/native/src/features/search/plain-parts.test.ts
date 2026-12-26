import { describe, expect, it } from 'vitest'

import { plainParts } from './plain-parts'

const shown = (before: string, match: string, after: string) =>
  plainParts(before, match, after)
    .map(({ text, isMatch }) => (isMatch ? `[${text}]` : text))
    .join('')

describe('plainParts', () => {
  it('drops the marks of Markdown and leaves the match where it was', () => {
    expect(shown('Then **fix the ', 'login', ' page** first')).toBe('Then fix the [login] page first')
    expect(shown('Run `pnpm ', 'check', '` in *this* folder')).toBe('Run pnpm [check] in this folder')
    expect(shown('## The ', 'plan', '\n> quoted ~~gone~~')).toBe('The [plan]\nquoted gone')
  })

  it('drops marks that lost their other half to the cut', () => {
    expect(shown('of it** and the ', 'relay', ' is **off')).toBe('of it and the [relay] is off')
  })

  it('keeps the words of a link', () => {
    expect(shown('See [the ', 'docs', '](https://example.com/a) now')).toBe('See the [docs] now')
  })

  it('keeps signs that mean themselves, and the match as it was typed', () => {
    expect(shown('snake_case_name and 2 * 3 * 4 and 2**8 for ', 'x', ' a[0](1)')).toBe(
      'snake_case_name and 2 * 3 * 4 and 2**8 for [x] a[0](1)'
    )
    expect(shown('Set ', '**bold**', ' here')).toBe('Set [**bold**] here')
    expect(shown('', 'a', '')).toBe('[a]')
  })

  it('keeps a character of two code units whole', () => {
    expect(shown('🙂 **ok** ', 'go', ' 👍🏽')).toBe('🙂 ok [go] 👍🏽')
  })
})
