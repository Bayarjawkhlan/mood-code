import { describe, expect, it } from 'vitest'
import { addPiece, spaceBetween, transcriptText } from './transcript'

describe('spaceBetween', () => {
  it('separates words, but not in scripts that write without spaces', () => {
    expect(spaceBetween('Open', 'it')).toBe(' ')
    expect(spaceBetween('Open ', 'it')).toBe('')
    expect(spaceBetween('', 'it')).toBe('')
    expect(spaceBetween('你好。', '今天')).toBe('')
    expect(spaceBetween('こんにちは', 'です')).toBe('')
    expect(spaceBetween('안녕', '하세요')).toBe(' ')
  })
})

describe('addPiece', () => {
  it('lets a later piece rewrite only what is still open', () => {
    const pieces = [
      { text: 'One.', revised: null },
      { text: 'open the fire', revised: null },
      { text: 'now', revised: 'Open the file now.' },
      { text: 'Next.', revised: null }
    ]
    expect(transcriptText(pieces.reduce(addPiece, { settled: '', open: '' }))).toBe('One. Open the file now. Next.')
  })
})
