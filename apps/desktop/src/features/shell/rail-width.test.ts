import { describe, expect, it } from 'vitest'
import { fullPageMinWidth, parseRailWidth, railWidthLimit, workbenchMinWidth } from './rail-width'

describe('parseRailWidth', () => {
  it('keeps a width in range and falls back on bad input', () => {
    expect(parseRailWidth(312.4)).toBe(312)
    expect(parseRailWidth(90)).toBe(200)
    expect(parseRailWidth(9000)).toBe(480)
    for (const raw of [undefined, null, '300', Number.NaN, {}]) expect(parseRailWidth(raw)).toBe(260)
  })
})

describe('railWidthLimit', () => {
  const page = { hasThreads: true, hasEditor: false, hasRightSidebar: false }

  it('leaves the page its minimum', () => {
    expect(railWidthLimit(1440, workbenchMinWidth(page))).toBe(480)
    expect(railWidthLimit(1000, workbenchMinWidth({ ...page, hasEditor: true }))).toBe(399)
    expect(railWidthLimit(900, workbenchMinWidth({ ...page, hasEditor: true, hasRightSidebar: true }))).toBe(200)
    expect(fullPageMinWidth('inbox')).toBe(680)
    expect(fullPageMinWidth('plugins')).toBe(360)
  })
})
