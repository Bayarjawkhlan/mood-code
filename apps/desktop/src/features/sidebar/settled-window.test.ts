import { describe, expect, it } from 'vitest'
import { windowOf } from './settled-window'

describe('windowOf', () => {
  const rows = { shown: 5, spare: 3 }

  it('renders the rows in view and a few around them', () => {
    expect(windowOf(0, 500, rows)).toEqual({ from: 0, to: 12 })
    expect(windowOf(100, 500, rows)).toEqual({ from: 97, to: 109 })
    expect(windowOf(495, 500, rows)).toEqual({ from: 492, to: 500 })
  })

  it('stays in a list that got shorter', () => {
    expect(windowOf(400, 8, rows)).toEqual({ from: 0, to: 8 })
    expect(windowOf(0, 2, rows)).toEqual({ from: 0, to: 2 })
  })
})
