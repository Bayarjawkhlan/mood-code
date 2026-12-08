import { describe, expect, it } from 'vitest'
import {
  clampCursor,
  fenceAround,
  findLanguage,
  imageIdsIn,
  imageToken,
  imageTokenRanges,
  imagesToTokens,
  isFenceOpener,
  languageToken,
  parseFences,
  pickableLanguages,
  serializeImages
} from './prompt-text'

describe('parseFences', () => {
  it('finds a closed block with its language and code range', () => {
    const text = 'hi\n```ts\nconst a = 1\nlet b\n```\nbye'
    const [fence] = parseFences(text)
    expect(fence).toEqual({ from: 3, openTo: 8, lang: 'ts', codeFrom: 9, codeTo: 26, closeFrom: 27, to: 30 })
    expect(text.slice(fence?.codeFrom, fence?.codeTo)).toBe('const a = 1\nlet b')
  })

  it('reads a bare fence as plain text and an empty line as code', () => {
    expect(parseFences('```\n\n```')).toEqual([
      { from: 0, openTo: 3, lang: '', codeFrom: 4, codeTo: 4, closeFrom: 5, to: 8 }
    ])
  })

  it('leaves an unclosed fence, one with no line inside, and indented fences as text', () => {
    expect(parseFences('```ts\ncode')).toEqual([])
    expect(parseFences('```\n```')).toEqual([])
    expect(parseFences('  ```\na\n  ```')).toEqual([])
  })

  it('pairs fences in order and closes only on bare backticks', () => {
    const fences = parseFences('```js\na\n```py\nb\n```\n```\nc\n```')
    expect(fences.map((fence) => fence.lang)).toEqual(['js', ''])
    expect(fences).toHaveLength(2)
  })

  it('recognises an opener line', () => {
    expect(isFenceOpener('```')).toBe(true)
    expect(isFenceOpener('```rust ')).toBe(true)
    expect(isFenceOpener('``` rust')).toBe(false)
    expect(isFenceOpener('a ```')).toBe(false)
  })
})

describe('fenceAround and clampCursor', () => {
  const text = '```\nab\n```\nx'
  const fences = parseFences(text)

  it('finds the block whose code holds the position', () => {
    expect(fenceAround(fences, 4)?.lang).toBe('')
    expect(fenceAround(fences, 6)?.lang).toBe('')
    expect(fenceAround(fences, 2)).toBeUndefined()
    expect(fenceAround(fences, 11)).toBeUndefined()
  })

  it('moves a cursor off the hidden fence lines into the code', () => {
    expect(clampCursor(fences, 0)).toBe(4)
    expect(clampCursor(fences, 3)).toBe(4)
    expect(clampCursor(fences, 8)).toBe(6)
    expect(clampCursor(fences, 10)).toBe(6)
    expect(clampCursor(fences, 5)).toBe(5)
    expect(clampCursor(fences, 11)).toBe(11)
  })
})

describe('languages', () => {
  it('prefers the short familiar name for a fence', () => {
    const tokenOf = (name: string) => pickableLanguages.find((entry) => entry.description.name === name)?.token
    expect(tokenOf('TypeScript')).toBe('ts')
    expect(tokenOf('JavaScript')).toBe('js')
    expect(tokenOf('Python')).toBe('python')
    expect(tokenOf('Shell')).toBe('sh')
    expect(tokenOf('C++')).toBe('cpp')
  })

  it('reads every picked token back as its language', () => {
    for (const { description, token } of pickableLanguages) expect(findLanguage(token)).toBe(description)
  })

  it('reads a file extension as its language', () => {
    expect(findLanguage('py')?.name).toBe('Python')
    expect(findLanguage('rs')?.name).toBe('Rust')
    expect(findLanguage('TypeScript')?.name).toBe('TypeScript')
    expect(findLanguage('')).toBeNull()
  })

  it('lists languages A to Z and skips names a fence cannot hold', () => {
    const names = pickableLanguages.map((entry) => entry.description.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })))
    expect(names).not.toContain('MS SQL')
  })

  it('has no token for a language with only spaced names', () => {
    const description = findLanguage('ms sql')
    expect(description && languageToken(description)).toBeNull()
  })
})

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
})
