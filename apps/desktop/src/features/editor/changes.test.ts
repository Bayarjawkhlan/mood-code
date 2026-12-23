import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { changesBetween } from './changes'

const apply = (before: string, after: string) => {
  const changes = ChangeSet.of(changesBetween(before, after), before.length)
  return { changes, text: changes.apply(Text.of(before.split('\n'))).toString() }
}

describe('changesBetween', () => {
  it('touches only what differs in each line, so the cursor stays where it was', () => {
    const before = 'one [[old]] end\nkept\ntwo [[old]] end'
    const after = 'one [[newer]] end\nkept\ntwo [[newer]] end'
    const { changes, text } = apply(before, after)
    expect(text).toBe(after)
    expect(changes.mapPos(before.indexOf('kept') + 2)).toBe(after.indexOf('kept') + 2)
  })

  it('handles a different number of lines and equal texts', () => {
    expect(apply('a\nb', 'a\nx\nb').text).toBe('a\nx\nb')
    expect(changesBetween('a\nb', 'a\nb')).toEqual([])
  })
})
