import { describe, expect, it } from 'vitest'
import { fromRawText, toRawText } from './text'

describe('fromRawText', () => {
  it('names the format and hands out plain text', () => {
    expect(fromRawText('')).toEqual({ text: '', format: { encoding: 'utf8', lineEnding: 'lf' } })
    expect(fromRawText('a\nb\n').format.lineEnding).toBe('lf')
    expect(fromRawText('a\r\nb\r\n')).toEqual({ text: 'a\nb\n', format: { encoding: 'utf8', lineEnding: 'crlf' } })
    expect(fromRawText('\uFEFFa\n')).toEqual({ text: 'a\n', format: { encoding: 'utf8Bom', lineEnding: 'lf' } })
  })

  it('takes the commoner ending of a mixed file', () => {
    expect(fromRawText('a\r\nb\r\nc\n').format.lineEnding).toBe('crlf')
    expect(fromRawText('a\r\nb\nc\n').format.lineEnding).toBe('lf')
  })
})

describe('toRawText', () => {
  it('puts back what fromRawText took away', () => {
    for (const raw of ['', 'a\nb', 'a\r\nb\r\n', '\uFEFFa\r\nb', '\uFEFF']) {
      const { text, format } = fromRawText(raw)
      expect(toRawText(text, format)).toBe(raw)
    }
  })
})
