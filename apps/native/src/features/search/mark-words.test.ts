import { describe, expect, it } from 'vitest'

import { markWords } from '@/features/search/mark-words'

describe('markWords', () => {
  it('marks every word in any case and keeps the text whole', () => {
    const parts = markWords('Fix the login, then LOGIN again', 'login fix')
    expect(parts.filter(({ isMatch }) => isMatch).map(({ text }) => text)).toEqual(['Fix', 'login', 'LOGIN'])
    expect(parts.map(({ text }) => text).join('')).toBe('Fix the login, then LOGIN again')
  })

  it('takes signs as they are', () => {
    expect(markWords('a (b) c', '(b)')).toEqual([{ text: 'a ' }, { text: '(b)', isMatch: true }, { text: ' c' }])
    expect(markWords('abc', ' ')).toEqual([{ text: 'abc' }])
  })
})
