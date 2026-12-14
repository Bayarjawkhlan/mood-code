import { EditorSelection, EditorState } from '@codemirror/state'
import type { StateCommand, Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  backspaceAtBlock,
  codeBlocks,
  deleteForwardAtBlock,
  deleteListMarker,
  fenceLanguageChange,
  hiddenMarkers,
  inlineMarkdown,
  leaveBlockBelow,
  listItem,
  markdownNewline,
  markdownSupport
} from './markdown'

// `|` marks the cursor.
const stateOf = (text: string, readOnly = false) => {
  const at = text.indexOf('|')
  const doc = at < 0 ? text : text.slice(0, at) + text.slice(at + 1)
  return EditorState.create({
    doc,
    selection: { anchor: at < 0 ? 0 : at },
    extensions: [markdownSupport, EditorState.readOnly.of(readOnly)]
  })
}

const withCursor = (state: EditorState) => {
  const text = state.doc.toString()
  const { head } = state.selection.main
  return `${text.slice(0, head)}|${text.slice(head)}`
}

const press = (text: string, command: StateCommand) => {
  let next = stateOf(text)
  const handled = command({ state: next, dispatch: (transaction: Transaction) => (next = transaction.state) })
  return { handled, text: withCursor(next) }
}

const hiddenText = (text: string, readOnly = false) => {
  const state = stateOf(text, readOnly)
  const { spans } = inlineMarkdown(state)
  const { fences, marks } = hiddenMarkers(state, codeBlocks(state), spans)
  return {
    fences: fences.map(({ block, side }) =>
      side === 'open' ? state.sliceDoc(block.from, block.openTo) : state.sliceDoc(block.closeFrom, block.to)
    ),
    marks: marks.map(({ from, to }) => [from, to])
  }
}

describe('Shift+Enter opens a code block', () => {
  it('adds the closing fence and puts the cursor inside', () => {
    expect(press('```|', markdownNewline).text).toBe('```\n|\n```')
  })

  it('keeps a hand-typed language', () => {
    expect(press('see\n```ts|', markdownNewline).text).toBe('see\n```ts\n|\n```')
  })

  it('opens above text that follows', () => {
    expect(press('```|\nafter', markdownNewline).text).toBe('```\n|\n```\nafter')
  })

  it('treats a closing fence as a plain line break', () => {
    expect(press('```\na\n```|', markdownNewline).text).toBe('```\na\n```\n|')
  })

  it('adds a first code line on the opener of a closed block', () => {
    expect(press('```|\na\n```', markdownNewline).text).toBe('```\n|\na\n```')
  })

  it('leaves backticks in the middle of a line alone', () => {
    expect(press('use ```|', markdownNewline).text).toBe('use ```\n|')
  })
})

describe('Shift+Enter inside a code block', () => {
  it('inserts a newline keeping the indent', () => {
    expect(press('```\n  a|\n```', markdownNewline).text).toBe('```\n  a\n  |\n```')
  })

  it('keeps one blank line inside the code', () => {
    expect(press('```\na\n|\n```', markdownNewline).text).toBe('```\na\n\n|\n```')
  })

  it('leaves on the second empty trailing line and drops both', () => {
    expect(press('```\na\n\n|\n```', markdownNewline).text).toBe('```\na\n```\n|')
  })

  it('leaves onto an empty line that follows the block', () => {
    expect(press('```\na\n\n|\n```\n\nb', markdownNewline).text).toBe('```\na\n```\n|\nb')
  })

  it('adds a line when text follows the block directly', () => {
    expect(press('```\na\n\n|\n```\nb', markdownNewline).text).toBe('```\na\n```\n|\nb')
  })

  it('keeps one empty line in a block that had no code', () => {
    expect(press('```\n\n|\n```', markdownNewline).text).toBe('```\n\n```\n|')
  })

  it('does not continue a list inside code', () => {
    expect(press('```\n- a|\n```', markdownNewline).text).toBe('```\n- a\n|\n```')
  })
})

describe('Down arrow leaves a block from its last line', () => {
  it('adds a line after a block that ends the text', () => {
    const { handled, text } = press('```\na\nb|\n```', leaveBlockBelow)
    expect(handled).toBe(true)
    expect(text).toBe('```\na\nb\n```\n|')
  })

  it('moves to the line after the block', () => {
    expect(press('```\na|\n```\nnext', leaveBlockBelow).text).toBe('```\na\n```\n|next')
  })

  it('does nothing above the last line', () => {
    expect(press('```\na|\nb\n```', leaveBlockBelow).handled).toBe(false)
  })
})

describe('Backspace and Delete at a block edge', () => {
  it('removes an empty block whole', () => {
    expect(press('x\n```\n|\n```', backspaceAtBlock).text).toBe('x\n|')
  })

  it('stops at the start of a block with code', () => {
    const { handled, text } = press('```\n|a\n```', backspaceAtBlock)
    expect(handled).toBe(true)
    expect(text).toBe('```\n|a\n```')
  })

  it('goes back into the block from the empty line below it', () => {
    expect(press('```\na\n```\n|', backspaceAtBlock).text).toBe('```\na|\n```')
  })

  it('does not join the last code line with the closing fence', () => {
    expect(press('```\na|\n```', deleteForwardAtBlock).handled).toBe(true)
    expect(press('```\na|b\n```', deleteForwardAtBlock).handled).toBe(false)
  })
})

describe('Shift+Enter in a list', () => {
  it.each([
    ['1. one|', '1. one\n2. |'],
    ['9) nine|', '9) nine\n10) |'],
    ['- dash|', '- dash\n- |'],
    ['* star|', '* star\n* |'],
    ['  - nested|', '  - nested\n  - |'],
    ['- sp|lit', '- sp\n- |lit']
  ])('continues %j', (before, after) => {
    expect(press(before, markdownNewline).text).toBe(after)
  })

  it.each([
    ['1. one\n2. |', '1. one\n|'],
    ['- a\n- |', '- a\n|']
  ])('leaves the list on an empty item %j', (before, after) => {
    expect(press(before, markdownNewline).text).toBe(after)
  })

  it('stays a plain line break for text that is not a list', () => {
    for (const text of ['**bold**|', 'a * b|', '1.5 kg|', 'plain|']) {
      const before = text.replaceAll('|', '')
      expect(press(text, markdownNewline).text).toBe(`${before}\n|`)
    }
  })

  it('keeps an inline code span and sends nothing extra', () => {
    expect(press('`x`|', markdownNewline).text).toBe('`x`\n|')
  })

  it('reads list items', () => {
    expect(listItem('3. x')).toEqual({ indent: '', next: '4. ', contentStart: 3, isEmpty: false })
    expect(listItem('- ')).toEqual({ indent: '', next: '- ', contentStart: 2, isEmpty: true })
    expect(listItem('-x')).toBeNull()
  })

  it('removes the marker on Backspace right after it', () => {
    expect(press('  - |a', deleteListMarker).text).toBe('  |a')
    expect(press('- a|', deleteListMarker).handled).toBe(false)
  })
})

describe('fence language', () => {
  it('rewrites the opening fence for a picked language', () => {
    const state = stateOf('```\na\n```')
    expect(fenceLanguageChange(state, 0, 'ts')).toEqual({ from: 3, to: 3, insert: 'ts' })
  })

  it('replaces a typed language and clears it for plain text', () => {
    const state = stateOf('x\n```py\na\n```')
    expect(fenceLanguageChange(state, 2, 'rust')).toEqual({ from: 5, to: 7, insert: 'rust' })
    expect(fenceLanguageChange(state, 2, '')).toEqual({ from: 5, to: 7, insert: '' })
    expect(fenceLanguageChange(state, 2, 'py')).toBeNull()
  })

  it('reads the language of each block', () => {
    expect(codeBlocks(stateOf('```ts\na\n```\n\n```\nb\n```')).map((block) => block.lang)).toEqual(['ts', ''])
  })

  it('ignores an unclosed fence and one with no line inside', () => {
    expect(codeBlocks(stateOf('```\na'))).toEqual([])
    expect(codeBlocks(stateOf('```\n```'))).toEqual([])
  })
})

describe('which markers hide', () => {
  it('hides both fence lines while the cursor is in the code', () => {
    expect(hiddenText('```ts\na|\n```').fences).toEqual(['```ts', '```'])
  })

  it('shows the fence line the cursor is on', () => {
    expect(hiddenText('```ts|\na\n```').fences).toEqual(['```'])
    expect(hiddenText('```ts\na\n```|').fences).toEqual(['```ts'])
  })

  it('hides inline markers unless the cursor is inside the span', () => {
    expect(hiddenText('|a **b** _c_ `d`').marks).toEqual([
      [2, 4],
      [5, 7],
      [8, 9],
      [10, 11],
      [12, 13],
      [14, 15]
    ])
    expect(hiddenText('a **b|** _c_').marks).toEqual([
      [8, 9],
      [10, 11]
    ])
  })

  it('reveals markers under a selection', () => {
    const state = stateOf('**a** **b**').update({ selection: EditorSelection.range(0, 7) }).state
    const { fences, marks } = hiddenMarkers(state, codeBlocks(state), inlineMarkdown(state).spans)
    expect(fences).toEqual([])
    expect(marks).toEqual([])
  })

  it('never reveals in a sent prompt', () => {
    expect(hiddenText('|**a**', true).marks).toEqual([
      [0, 2],
      [3, 5]
    ])
    expect(hiddenText('|```\na\n```', true).fences).toEqual(['```', '```'])
  })

  it.each(['snake_case_name', 'a * b * c', 'src/**/*.ts', 'path/to_file_x.rs', 'x__y__z'])(
    'leaves %j plain',
    (text) => {
      expect(inlineMarkdown(stateOf(text)).spans).toEqual([])
    }
  )

  it('styles nothing inside a code block', () => {
    expect(inlineMarkdown(stateOf('```\n**a** `b`\n```')).spans).toEqual([])
  })

  it('reads list markers', () => {
    expect(inlineMarkdown(stateOf('1. a\n2. b\n\n- c')).lists).toEqual([
      { from: 0, to: 2, kind: 'ordered' },
      { from: 5, to: 7, kind: 'ordered' },
      { from: 11, to: 12, kind: 'bullet' }
    ])
  })
})
