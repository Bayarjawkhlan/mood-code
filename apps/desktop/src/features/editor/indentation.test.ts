import { Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import type { EditorConfig } from '@/lib/ipc'
import { convertIndent, detectIndent, resolveIndent } from './indentation'
import type { Indent } from './indentation'

const NOTHING: EditorConfig = {
  indentStyle: null,
  indentSize: null,
  tabWidth: null,
  lineEnding: null,
  finalNewline: null,
  trimTrailingSpaces: null,
  maxLineLength: null
}
const TWO: Indent = { style: 'space', size: 2 }
const FOUR: Indent = { style: 'space', size: 4 }

const detect = (text: string) => detectIndent(text.split('\n'))

describe('detectIndent', () => {
  it('finds the step between lines', () => {
    expect(detect('a {\n  b {\n    c\n  }\n}')).toEqual(TWO)
    expect(detect('def a():\n    b\n    if c:\n        d\n    e\n')).toEqual(FOUR)
    expect(detect('a {\n\tb {\n\t\tc\n\t}\n}')).toEqual({ style: 'tab', size: 4 })
  })

  it('is not misled by comments, blank lines or lines moved in to line up', () => {
    expect(detect('/**\n * a\n * b\n */\nfn {\n    a\n\n    b\n}\n')).toEqual(FOUR)
    expect(detect('f(a,\n  b)\ng {\n  c\n  d(e,\n         f)\n}\nh {\n  i\n}')).toEqual(TWO)
  })

  it('says nothing about a flat file', () => {
    expect(detect('a\nb\n')).toBeNull()
    expect(detect('')).toBeNull()
  })
})

describe('resolveIndent', () => {
  it('takes the choice, then .editorconfig, then the file, then the setting', () => {
    const config = { ...NOTHING, indentStyle: 'tab', indentSize: 8, tabWidth: 8 } as const
    expect(resolveIndent(FOUR, config, TWO, TWO)).toMatchObject({ indent: FOUR, source: 'chosen' })
    expect(resolveIndent(null, config, TWO, TWO)).toMatchObject({
      indent: { style: 'tab', size: 8 },
      source: 'editorConfig',
      tabWidth: 8
    })
    expect(resolveIndent(null, NOTHING, FOUR, TWO)).toMatchObject({ indent: FOUR, source: 'file' })
    expect(resolveIndent(null, null, null, TWO)).toMatchObject({ indent: TWO, source: 'settings', ruler: null })
  })

  it('fills in what .editorconfig leaves out', () => {
    expect(resolveIndent(null, { ...NOTHING, indentStyle: 'space' }, FOUR, TWO).indent).toEqual(FOUR)
    expect(resolveIndent(null, { ...NOTHING, indentStyle: 'tab' }, FOUR, TWO).indent).toEqual({ style: 'tab', size: 4 })
    expect(resolveIndent(null, { ...NOTHING, indentSize: 4 }, null, TWO).indent).toEqual(FOUR)
    expect(resolveIndent(null, { ...NOTHING, maxLineLength: 80 }, null, TWO).ruler).toBe(80)
  })
})

describe('convertIndent', () => {
  const convert = (text: string, indent: Indent) => {
    const doc = Text.of(text.split('\n'))
    const changes = convertIndent(doc, { indent, source: 'chosen', tabWidth: indent.size, ruler: null })
    return changes.reduceRight((next, { from, to, insert }) => next.slice(0, from) + insert + next.slice(to), text)
  }

  it('changes levels and keeps what lines up', () => {
    expect(convert('a\n    b\n        c\n     * d\n', TWO)).toBe('a\n  b\n    c\n   * d\n')
    expect(convert('a\n  b\n    c\n', { style: 'tab', size: 4 })).toBe('a\n\tb\n\t\tc\n')
    expect(convert('a\n\tb\n\t\tc\n', TWO)).toBe('a\n  b\n    c\n')
  })
})
