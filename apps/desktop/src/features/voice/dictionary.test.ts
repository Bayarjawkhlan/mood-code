import { describe, expect, it } from 'vitest'
import { parseDictionary, parseVoiceLanguage, splitSoundsLike } from './dictionary'

describe('the dictation language', () => {
  it('is English unless a language was chosen', () => {
    const codes = ['de', 'en', 'mn']
    expect(parseVoiceLanguage('system', codes)).toBe('en')
    expect(parseVoiceLanguage(undefined, codes)).toBe('en')
    expect(parseVoiceLanguage('xx', codes)).toBe('en')
    expect(parseVoiceLanguage('mn', codes)).toBe('mn')
    expect(parseVoiceLanguage('auto', codes)).toBe('auto')
  })
})

describe('the dictionary', () => {
  it('reads saved terms and drops what is none', () => {
    expect(
      parseDictionary([{ term: ' Tauri ', soundsLike: ['tory', 3] }, { term: 'Zustand' }, { term: ' ' }, 'Vite', null])
    ).toEqual([
      { term: 'Tauri', soundsLike: ['tory'] },
      { term: 'Zustand', soundsLike: [] }
    ])
    expect(parseDictionary('broken')).toEqual([])
  })

  it('splits sounds-like words at commas', () => {
    expect(splitSoundsLike(' tory, tour e ,, ')).toEqual(['tory', 'tour e'])
  })
})
