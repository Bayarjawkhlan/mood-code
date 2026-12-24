import { Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { coloredTokens } from './semantic-tokens'

const legend = {
  tokenTypes: ['function', 'comment', 'variable', 'enumMember'],
  tokenModifiers: ['x', 'defaultLibrary']
}
const doc = Text.of(['const a = run(b)', '// note', 'console.log(Kind.One)'])
const all = { from: 0, to: doc.length }

const shown = (data: Array<number>, within = all) =>
  coloredTokens(doc, data, legend, within).map(({ from, to, color }) => [doc.sliceString(from, to), color])

describe('coloredTokens', () => {
  const data = [0, 6, 1, 2, 0, 0, 4, 3, 0, 0, 1, 0, 7, 1, 0, 1, 0, 7, 2, 2, 0, 8, 3, 0, 2, 0, 9, 3, 3, 0]

  it('counts from the token before and leaves the grammar its own', () => {
    expect(shown(data)).toEqual([
      ['a', 'variable'],
      ['run', 'function'],
      ['console', 'support'],
      ['log', 'support'],
      ['One', 'constant']
    ])
  })

  it('gives only what is in sight', () => {
    expect(shown(data, { from: 0, to: 10 }).length).toBe(2)
    expect(shown(data, { from: doc.line(3).from, to: doc.length }).length).toBe(3)
  })

  it('ends at nonsense instead of failing', () => {
    expect(shown([99, 0, 3, 0, 0])).toEqual([])
    expect(shown([0, 6, 999, 2, 0, 0, 1])).toEqual([['a = run(b)', 'variable']])
    expect(shown([0, 6, 1, 77, 0])).toEqual([])
  })
})
