import { describe, expect, it } from 'vitest'
import { parseNotebook } from './notebook'

const notebook = (cells: Array<unknown>) =>
  JSON.stringify({ nbformat: 4, metadata: { language_info: { name: 'python' } }, cells })

const outputsOf = (outputs: Array<unknown>) => {
  const cell = parseNotebook(notebook([{ cell_type: 'code', execution_count: 3, source: ['a = 1\n', 'a'], outputs }]))
    ?.cells[0]
  return cell?.type === 'code' ? cell.outputs : null
}

describe('parseNotebook', () => {
  it('joins the lines of a cell and keeps its number', () => {
    expect(
      parseNotebook(
        notebook([
          { cell_type: 'markdown', source: '# Hi' },
          { cell_type: 'code', execution_count: 3, source: ['a = 1\n', 'a'], outputs: [] }
        ])
      )
    ).toEqual({
      language: 'python',
      cells: [
        { type: 'markdown', text: '# Hi' },
        { type: 'code', text: 'a = 1\na', count: 3, outputs: [] }
      ]
    })
  })

  it('shows a picture before the HTML and the text of the same output', () => {
    const data = { 'text/plain': '<Figure>', 'text/html': '<b>x</b>', 'image/png': 'QUJD\n' }
    expect(outputsOf([{ output_type: 'display_data', data }])).toEqual([
      { type: 'image', src: 'data:image/png;base64,QUJD' }
    ])
  })

  it('takes the colours out of errors and streams', () => {
    expect(
      outputsOf([
        { output_type: 'stream', name: 'stdout', text: ['one\n', 'two'] },
        { output_type: 'error', ename: 'E', evalue: 'bad', traceback: ['\u001B[0;31mE\u001B[0m: bad'] }
      ])
    ).toEqual([
      { type: 'text', text: 'one\ntwo', isError: false },
      { type: 'text', text: 'E: bad', isError: true }
    ])
  })

  it('leaves out outputs it cannot show', () => {
    expect(outputsOf([{ output_type: 'display_data', data: { 'application/x-widget': {} } }, 5])).toEqual([])
  })

  it('is null for anything that is no notebook', () => {
    expect(parseNotebook('{"cells": [')).toBeNull()
    expect(parseNotebook('[]')).toBeNull()
    expect(parseNotebook('{"name": "x"}')).toBeNull()
  })
})
