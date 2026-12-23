import { describe, expect, it } from 'vitest'
import type { PageSize } from './page-size'
import { collapse, cutHeight, expand, pageBox, startSize, waitBefore, withReport } from './page-size'

const CUT = 500

// A page whose height is its window's plus what does not fit in it.
const measured = (size: PageSize, pageHeight: (view: number) => number) => {
  const view = pageBox(size, CUT).frame
  return withReport(size, { height: pageHeight(view), view }, CUT)
}

describe('page size', () => {
  it('cuts at 70 % of the thread, but never to a sliver', () => {
    expect(cutHeight(1000)).toBe(700)
    expect(cutHeight(100)).toBe(200)
  })

  it('follows a short page and leaves its window alone, so the page cannot react to its own height', () => {
    const size = measured(startSize(null), () => 180)
    expect(pageBox(size, CUT)).toEqual({ box: 180, frame: CUT, isTaller: false, canScroll: false })
  })

  it('shows a tall page whole and cuts it again', () => {
    const cut = measured(startSize(null), () => 3000)
    expect(pageBox(cut, CUT)).toMatchObject({ box: CUT, isTaller: true })
    const all = measured(expand(cut), () => 3000)
    expect(pageBox(all, CUT)).toMatchObject({ box: 3000, frame: 3000, canScroll: false })
    expect(pageBox(collapse(all), CUT)).toMatchObject({ box: CUT, frame: CUT })
  })

  it('shows a page that fills the window at the cut height', () => {
    const size = measured(startSize(null), (view) => view)
    expect(pageBox(size, CUT)).toMatchObject({ box: CUT, isTaller: false })
  })

  it('lets a page that always grows with its window scroll inside instead of growing without end', () => {
    let size = expand(measured(startSize(null), (view) => view + 200))
    for (let step = 0; step < 20; step += 1) size = measured(size, (view) => view + 200)
    expect(pageBox(size, CUT)).toEqual({ box: CUT, frame: CUT, isTaller: true, canScroll: true })
  })

  it('follows an open page that gets longer or shorter by itself', () => {
    let size = measured(expand(measured(startSize(null), () => 900)), () => 900)
    size = measured(
      measured(size, () => 1200),
      () => 1200
    )
    expect(pageBox(size, CUT)).toMatchObject({ box: 1200, canScroll: false })
    expect(
      pageBox(
        measured(size, () => 950),
        CUT
      ).box
    ).toBe(950)
  })

  it('drops a height from a window the frame no longer has', () => {
    const size = startSize(300)
    expect(withReport(size, { height: 2000, view: 900 }, CUT)).toBe(size)
  })
})

describe('waitBefore', () => {
  it('lets a page change its height a few times, then slowly, then no more', () => {
    expect(waitBefore([], Number.NEGATIVE_INFINITY, 0)).toBe(0)
    expect(waitBefore([], 1000, 1050)).toBe(150)
    expect(waitBefore([0, 200, 400, 600, 800], 800, 1000)).toBe(9000)
    expect(
      waitBefore(
        Array.from({ length: 20 }, (_, index) => index * 2000),
        0,
        1e9
      )
    ).toBeNull()
  })
})
