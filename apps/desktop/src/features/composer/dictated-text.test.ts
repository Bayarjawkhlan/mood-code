import { EditorState } from '@codemirror/state'
import type { TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  addDictated,
  beginDictation,
  dictatedText,
  endDictation,
  insertDictated,
  removeDictated
} from './dictated-text'

const start = (doc: string, anchor = doc.length, head = anchor) => {
  const state = EditorState.create({ doc, selection: { anchor, head }, extensions: [dictatedText] })
  return state.update(beginDictation(state)).state
}

const change = (state: EditorState, spec: TransactionSpec) => state.update(spec).state
const say = (state: EditorState, text: string, revised: string | null = null) =>
  change(state, addDictated(state, { text, revised }))
const cancel = (state: EditorState) => change(state, removeDictated(state)).doc.toString()

describe('dictated text', () => {
  it('adds each piece after the one before and moves the cursor along', () => {
    const state = say(say(start('Please'), 'Open the file.'), 'Then close it.')
    expect(state.doc.toString()).toBe('Please Open the file. Then close it.')
    expect(state.selection.main.head).toBe(state.doc.length)
    expect(cancel(state)).toBe('Please')
  })

  it('goes on in its own place when the cursor moves away', () => {
    let state = say(start('one two', 3), 'first')
    expect(state.doc.toString()).toBe('one first two')
    state = change(state, { selection: { anchor: 0 } })
    state = say(state, 'second')
    expect(state.doc.toString()).toBe('one first second two')
    expect(state.selection.main.head).toBe(0)
    expect(cancel(state)).toBe('one two')
  })

  it('keeps a space before the word that follows', () => {
    const state = say(say(start('foo bar', 4), 'hello'), 'there')
    expect(state.doc.toString()).toBe('foo hello there bar')
    expect(cancel(state)).toBe('foo bar')
  })

  it('leaves typed words when it is cancelled, also inside dictated text', () => {
    let state = say(start(''), 'open the file')
    state = change(state, { changes: { from: 0, insert: 'Please ' }, selection: { anchor: 7 } })
    state = change(state, { changes: { from: 16, insert: 'big ' } })
    state = say(state, 'now')
    expect(state.doc.toString()).toBe('Please open the big file now')
    expect(cancel(state)).toBe('Please big ')
  })

  it('survives the text being sent or replaced meanwhile', () => {
    let state = say(start('hi'), 'there')
    state = change(state, { changes: { from: 0, to: state.doc.length } })
    state = say(state, 'more')
    expect(state.doc.toString()).toBe('more')
    expect(cancel(state)).toBe('')
  })

  it('replaces a selection with the first piece and gives it back on cancel', () => {
    let state = say(start('make it red now', 8, 11), 'blue')
    expect(state.doc.toString()).toBe('make it blue now')
    state = say(state, 'or green')
    expect(state.doc.toString()).toBe('make it blue or green now')
    expect(cancel(state)).toBe('make it red now')
    expect(cancel(start('make it red', 8, 11))).toBe('make it red')
  })

  it('writes a sentence anew when it was heard as a whole', () => {
    let state = say(say(start('Please'), 'Open the'), 'file.', 'open the file.')
    expect(state.doc.toString()).toBe('Please open the file.')
    expect(state.selection.main.head).toBe(state.doc.length)
    state = say(state, 'Then stop.')
    state = say(state, 'It.', 'Then stop it.')
    expect(state.doc.toString()).toBe('Please open the file. Then stop it.')
    expect(cancel(state)).toBe('Please')
  })

  it('keeps the cursor and the words around while it revises', () => {
    let state = say(start('one two', 3), 'red gren blue')
    state = change(state, { selection: { anchor: 7 } })
    state = say(state, 'now', 'red green blue now')
    expect(state.doc.toString()).toBe('one red green blue now two')
    expect(state.selection.main.head).toBe(7)
    expect(cancel(state)).toBe('one two')
  })

  it('leaves text alone once somebody edited it and only adds what is new', () => {
    let state = say(start(''), 'open the fyle')
    state = change(state, { changes: { from: 10, to: 11, insert: 'i' } })
    state = say(state, 'please', 'open the phial please')
    expect(state.doc.toString()).toBe('open the file please')
    state = say(state, 'again.', 'open the phial please again.')
    expect(state.doc.toString()).toBe('open the file please again.')
    expect(say(state, 'Next.', null).doc.toString()).toBe('open the file please again. Next.')
  })

  it('still revises when words were typed behind it', () => {
    let state = say(start(''), 'open the')
    state = change(state, { changes: { from: 8, insert: ' (soon)' }, selection: { anchor: 15 } })
    state = say(state, 'file', 'Open the file')
    expect(state.doc.toString()).toBe('Open the file (soon)')
    expect(say(state, 'Next').doc.toString()).toBe('Open the file (soon) Next')
    expect(cancel(state)).toBe(' (soon)')
  })

  it('leaves words typed over the selection before the first piece', () => {
    let state = start('keep old', 5, 8)
    state = change(state, { changes: { from: 5, to: 8, insert: 'm' }, selection: { anchor: 6 } })
    state = change(state, { changes: { from: 6, insert: 'ine' }, selection: { anchor: 9 } })
    state = say(state, 'said')
    expect(state.doc.toString()).toBe('keep mine said')
    expect(cancel(state)).toBe('keep mine')
  })

  it('still replaces the selection after a change elsewhere', () => {
    let state = start('keep old', 5, 8)
    state = change(state, { changes: { from: 0, insert: 'Do ' } })
    expect(say(state, 'new').doc.toString()).toBe('Do keep new')
  })

  it('puts no spaces into text that has none', () => {
    const state = say(say(start('打开。文件', 3), '今天'), '天气')
    expect(state.doc.toString()).toBe('打开。今天天气文件')
    expect(say(start('Use'), 'ไฟล์').doc.toString()).toBe('Useไฟล์')
  })

  it('takes a whole dictation at the cursor and over a selection', () => {
    const insert = (text: string, from: number, to = from) => {
      const state = EditorState.create({ doc: 'open file', selection: { anchor: from, head: to } })
      const next = state.update(insertDictated(state, text)).state
      return { text: next.doc.toString(), cursor: next.selection.main.head }
    }
    expect(insert('the big', 4)).toEqual({ text: 'open the big file', cursor: 12 })
    expect(insert('Close the', 0, 4)).toEqual({ text: 'Close the file', cursor: 9 })
    expect(insert('now.', 9)).toEqual({ text: 'open file now.', cursor: 14 })
  })

  it('forgets everything at the end', () => {
    const state = change(say(start(''), 'done'), endDictation())
    expect(cancel(state)).toBe('done')
    expect(say(state, 'late').doc.toString()).toBe('done')
  })
})
