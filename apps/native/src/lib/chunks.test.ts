import { describe, expect, it } from 'vitest'

import { markdownChunks } from './chunks'

describe('markdownChunks', () => {
  it('cuts only at blank lines past the size and keeps all of the text', () => {
    const text = ['# One', '', 'aaaa', 'bbbb', '', 'cccc', '', 'dddd'].join('\n')
    expect(markdownChunks(text, 10)).toEqual(['# One\n\naaaa\nbbbb', 'cccc\n\ndddd'])
  })

  it('never cuts inside a code block', () => {
    const code = ['```ts', 'a', '', 'b', '```'].join('\n')
    expect(markdownChunks(`${code}\n\nend`, 1)).toEqual([code, 'end'])
  })

  it('has nothing for an empty text', () => {
    expect(markdownChunks('\n\n')).toEqual([])
  })
})
