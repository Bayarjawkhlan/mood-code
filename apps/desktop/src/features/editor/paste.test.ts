import { indentUnit } from '@codemirror/language'
import type { LanguageSupport } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { pasteIndentation } from './paste'

const load = (name: string) => {
  const language = languages.find((item) => item.name === name)
  if (!language) throw new Error(name)
  return language.load()
}

const js = await load('TypeScript')
const markdown = await load('Markdown')
const python = await load('Python')
const yaml = await load('YAML')

// `|` marks each cursor.
const paste = (text: string, pasted: string, language: LanguageSupport | null, unit = '  ') => {
  const parts = text.split('|')
  const cursors = parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('').length)
  const state = EditorState.create({
    doc: parts.join(''),
    selection: EditorSelection.create(cursors.map((at) => EditorSelection.cursor(at))),
    extensions: [
      language ?? [],
      indentUnit.of(unit),
      EditorState.tabSize.of(unit === '\t' ? 4 : unit.length),
      EditorState.allowMultipleSelections.of(true),
      pasteIndentation
    ]
  })
  const transaction = state.update(state.replaceSelection(pasted), { userEvent: 'input.paste' })
  const { doc, selection } = transaction.state
  const { head } = selection.main
  return `${doc.sliceString(0, head)}|${doc.sliceString(head)}`
}

describe('pasteIndentation', () => {
  it('moves whole lines to where the code around them is', () => {
    const pasted = '      if (a) {\n        b()\n      }\n'
    expect(paste('f(() => {\n  |\n})', pasted, js)).toBe('f(() => {\n  if (a) {\n    b()\n  }\n|\n})')
    expect(paste('f(() => {\n|\n})', pasted, js)).toBe('f(() => {\n  if (a) {\n    b()\n  }\n|\n})')
    expect(paste('|', pasted, js)).toBe('if (a) {\n  b()\n}\n|')
  })

  it('finds what the first line lost when the copy began in its middle', () => {
    expect(paste('{\n  |\n}', 'if (a) {\n        b()\n      }', js)).toBe('{\n  if (a) {\n    b()\n  }|\n}')
    expect(paste('{\n  const c = |\n}', '{\n      d: 1\n    }', js)).toBe('{\n  const c = {\n    d: 1\n  }|\n}')
    expect(paste('{\n  |\n}', 'a()\n      b()', js)).toBe('{\n  a()\n  b()|\n}')
  })

  it('changes the size and the kind of the steps', () => {
    expect(paste('|', 'if (a) {\n    if (b) {\n        c()\n    }\n}', js)).toBe(
      'if (a) {\n  if (b) {\n    c()\n  }\n}|'
    )
    expect(paste('{\n\t|\n}', 'if (a) {\n  b()\n}', js, '\t')).toBe('{\n\tif (a) {\n\t\tb()\n\t}|\n}')
    expect(paste('|', 'if (a) {\n\tb()\n}', js)).toBe('if (a) {\n  b()\n}|')
  })

  it('goes by the cursor where the column has a meaning', () => {
    expect(paste('def a():\n    b()\n    |', 'if c:\n    d()\n', python, '    ')).toBe(
      'def a():\n    b()\n    if c:\n        d()\n|'
    )
    expect(paste('a:\n  b: 1\n|', 'c:\n  d: 1\n', yaml)).toBe('a:\n  b: 1\nc:\n  d: 1\n|')
  })

  it('leaves other pastes alone', () => {
    expect(paste('{\n|\n}', 'word', js)).toBe('{\nword|\n}')
    expect(paste('|', '    code\n', markdown)).toBe('    code\n|')
    expect(paste('  |', '    a\n    b', null)).toBe('      a\n    b|')
    expect(paste('{|\n{|', '    a\n    b', js)).toBe('{    a\n    b|\n{    a\n    b')
    const template = 'x`\n        kept\n`'
    expect(paste('{\n  |\n}', template, js)).toBe(`{\n  ${template}|\n}`)
  })
})
