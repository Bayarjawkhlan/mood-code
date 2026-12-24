import { describe, expect, it } from 'vitest'
import { appendText, imageIdsIn, imageToken, imageTokenRanges, imagesToTokens, serializeImages } from './prompt-text'

describe('image tokens', () => {
  const images = new Map([
    ['a', 'first'],
    ['b', 'second']
  ])

  it('numbers images in text order and sends them in that order', () => {
    const text = `see ${imageToken('b')} then ${imageToken('a')}`
    expect(serializeImages(text, images)).toEqual({
      text: 'see [Image #1] then [Image #2]',
      images: ['second', 'first']
    })
  })

  it('gives a pasted copy of a chip the same number and leaves unknown tokens as text', () => {
    const text = `${imageToken('a')} ${imageToken('x')} ${imageToken('a')}`
    expect(serializeImages(text, images)).toEqual({ text: '[Image #1] [image:x] [Image #1]', images: ['first'] })
  })

  it('finds token ranges and the ids once each', () => {
    const text = `x${imageToken('a')}${imageToken('b')}${imageToken('a')}`
    expect(imageTokenRanges(text)[0]).toEqual({ id: 'a', from: 1, to: 10 })
    expect(imageIdsIn(text)).toEqual(['a', 'b'])
  })

  it('turns placeholders back into chips and appends images the text never names', () => {
    expect(imagesToTokens('look [Image #2] here', ['a', 'b', 'c'])).toBe(
      `look ${imageToken('b')} here ${imageToken('a')} ${imageToken('c')}`
    )
    expect(imagesToTokens('[Image #4] stays', ['a'])).toBe(`[Image #4] stays ${imageToken('a')}`)
    expect(imagesToTokens('', ['a'])).toBe(imageToken('a'))
    expect(imagesToTokens('no images', [])).toBe('no images')
  })

  it('round-trips a composer draft through the sent form', () => {
    const draft = `fix ${imageToken('b')} like ${imageToken('a')}`
    const sent = serializeImages(draft, images)
    expect(imagesToTokens(sent.text, ['b', 'a'])).toBe(draft)
  })

  it('keeps a draft that holds a fenced block as its plain text', () => {
    const draft = `before\n\`\`\`ts\nconst a = 1\n\`\`\`\n${imageToken('a')} after`
    const sent = serializeImages(draft, images)
    expect(sent.text).toBe('before\n```ts\nconst a = 1\n```\n[Image #1] after')
    expect(imagesToTokens(sent.text, ['a'])).toBe(draft)
  })
})

describe('appendText', () => {
  it('puts one space between a draft and dictated text', () => {
    expect(appendText('', 'hello')).toBe('hello')
    expect(appendText('Fix this', 'hello')).toBe('Fix this hello')
    expect(appendText('Fix this\n', 'hello')).toBe('Fix this\nhello')
    expect(appendText('打开文件', '然后关闭')).toBe('打开文件然后关闭')
  })
})
