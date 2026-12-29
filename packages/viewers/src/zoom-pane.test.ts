import { describe, expect, it } from 'vitest'
import { zoomedAt } from './zoom-pane'

describe('zoomedAt', () => {
  it('keeps what is under the pointer in place', () => {
    const before = { scale: 2, x: 10, y: -20 }
    const after = zoomedAt(before, 1.5, 100, 40)
    const under = ({ scale, x, y }: typeof before) => [(100 - x) / scale, (40 - y) / scale]
    expect(under(after)).toEqual(under(before))
  })

  it('stops at the limits without moving', () => {
    const most = zoomedAt({ scale: 1, x: 0, y: 0 }, 1000, 50, 50)
    expect(zoomedAt(most, 2, 80, 80)).toEqual(most)
  })
})
