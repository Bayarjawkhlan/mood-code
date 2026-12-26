import type { ComposerCommandView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { matchCommands, replaceToken, tokenAt } from './tokens'

// The bar marks the cursor.
const at = (marked: string) => {
  const cursor = marked.indexOf('|')
  return { text: marked.slice(0, cursor) + marked.slice(cursor + 1), cursor }
}

const token = (marked: string) => {
  const { text, cursor } = at(marked)
  return tokenAt(text, cursor)
}

const picked = (marked: string, insert: string) => {
  const { text, cursor } = at(marked)
  const found = tokenAt(text, cursor)
  if (!found) return null
  const next = replaceToken(text, found, insert)
  return `${next.text.slice(0, next.cursor)}|${next.text.slice(next.cursor)}`
}

describe('tokenAt', () => {
  it('finds a command only at the start of the text', () => {
    expect(token('/|')).toEqual({ kind: 'command', query: '', start: 0, end: 1 })
    expect(token('/rev|iew')).toEqual({ kind: 'command', query: 'rev', start: 0, end: 7 })
    expect(token('  /rev|')).toMatchObject({ kind: 'command', start: 2 })
    expect(token('see /rev|')).toBeNull()
    expect(token('/review the diff|')).toBeNull()
  })

  it('finds a mention at the cursor, anywhere in the text', () => {
    expect(token('@|')).toMatchObject({ kind: 'mention', query: '' })
    expect(token('fix @src/ma| please')).toEqual({ kind: 'mention', query: 'src/ma', start: 4, end: 11 })
    expect(token('(@ipc|')).toMatchObject({ query: 'ipc', start: 1 })
    expect(token('one\n@two|')).toMatchObject({ query: 'two', start: 4 })
    expect(token('@one and @tw|o')).toMatchObject({ query: 'tw', start: 9, end: 13 })
  })

  it('leaves email addresses and a finished mention alone', () => {
    expect(token('me@example.com|')).toBeNull()
    expect(token('@src/a.ts |')).toBeNull()
    expect(token('|@src')).toBeNull()
  })
})

describe('replaceToken', () => {
  it('replaces the whole word and puts the cursor after one space', () => {
    expect(picked('fix @ma|', '@src/main.tsx')).toBe('fix @src/main.tsx |')
    expect(picked('fix @ma|rk now', '@src/main.tsx')).toBe('fix @src/main.tsx |now')
    expect(picked('/re|', '/review')).toBe('/review |')
  })

  it('keeps an inserted text that ends with its own space', () => {
    expect(picked('/tem|', 'Write a test for:\n')).toBe('Write a test for:\n|')
  })
})

describe('matchCommands', () => {
  const command = (name: string, description = ''): ComposerCommandView => ({
    name,
    description,
    kind: 'command',
    argumentHint: null
  })

  it('puts names that start with the query first, then words in a name, then descriptions', () => {
    const list = [command('init', 'Start a review file'), command('code-review'), command('preview'), command('review')]
    expect(matchCommands(list, 'Rev').map((item) => item.name)).toEqual(['review', 'code-review', 'preview', 'init'])
    expect(matchCommands(list, 'zzz')).toEqual([])
    expect(matchCommands(list, '')).toHaveLength(4)
  })
})
