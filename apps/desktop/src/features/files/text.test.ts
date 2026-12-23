import { describe, expect, it } from 'vitest'
import { fromRawText, toRawText } from './text'

describe('fromRawText', () => {
  it('names the format and hands out plain text', () => {
    expect(fromRawText('', true)).toEqual({ text: '', format: { encoding: 'utf8', lineEnding: 'lf' } })
    expect(fromRawText('a\nb\n', true).format.lineEnding).toBe('lf')
    expect(fromRawText('a\r\nb\r\n', true)).toEqual({
      text: 'a\nb\n',
      format: { encoding: 'utf8', lineEnding: 'crlf' }
    })
    expect(fromRawText('\uFEFFa\n', true)).toEqual({ text: 'a\n', format: { encoding: 'utf8Bom', lineEnding: 'lf' } })
  })

  it('keeps a mixed file mixed only where a save can', () => {
    for (const raw of ['a\r\nb\n', 'a\rb\r', 'a\r\nb\rc']) {
      expect(fromRawText(raw, true).format.lineEnding).toBe('mixed')
    }
    expect(fromRawText('a\r\nb\r\nc\n', false).format.lineEnding).toBe('crlf')
    expect(fromRawText('a\r\nb\nc\n', false).format.lineEnding).toBe('lf')
  })
})

describe('toRawText', () => {
  it('puts back what fromRawText took away', () => {
    for (const raw of ['', 'a\nb', 'a\r\nb\r\n', '\uFEFFa\r\nb', '\uFEFF']) {
      const { text, format } = fromRawText(raw, true)
      expect(toRawText(text, format)).toBe(raw)
    }
  })
})
