import { describe, expect, it } from 'vitest'
import { pageMinWidth, parseRailWidth, railWidthLimit } from './rail-width'

describe('parseRailWidth', () => {
  it('keeps a width in range and falls back on bad input', () => {
    expect(parseRailWidth(312.4)).toBe(312)
    expect(parseRailWidth(90)).toBe(200)
    expect(parseRailWidth(9000)).toBe(480)
    for (const raw of [undefined, null, '300', Number.NaN, {}]) expect(parseRailWidth(raw)).toBe(260)
  })
})

describe('railWidthLimit', () => {
  const page = { hasList: false, hasThreads: true, hasEditor: false, hasRightSidebar: false }

  it('leaves the page its minimum', () => {
    expect(railWidthLimit(1440, pageMinWidth(page))).toBe(480)
    expect(railWidthLimit(1000, pageMinWidth({ ...page, hasEditor: true }))).toBe(399)
    expect(railWidthLimit(900, pageMinWidth({ ...page, hasEditor: true, hasRightSidebar: true }))).toBe(200)
    expect(pageMinWidth({ ...page, hasThreads: false, hasList: true })).toBe(581)
  })
})
