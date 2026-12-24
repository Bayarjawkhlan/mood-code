import { describe, expect, it } from 'vitest'
import { emptyReason, readPageMessage } from './page-message'

const report = { moodPage: 1, height: 320.2, view: 500, isDrawn: true, isBlocked: false, isLoaded: true }

describe('readPageMessage', () => {
  it('rounds a height up and bounds it', () => {
    expect(readPageMessage(report)).toMatchObject({ type: 'report', report: { height: 321, view: 500 } })
    expect(readPageMessage({ ...report, height: 1e12 })).toMatchObject({ report: { height: 20_000 } })
  })

  it('drops everything that is not a finite height from this script', () => {
    for (const height of [Number.NaN, Number.POSITIVE_INFINITY, -1, '300', null, {}, undefined])
      expect(readPageMessage({ ...report, height })).toBeNull()
    for (const data of [null, 'text', 5, [], {}, { ...report, moodPage: 2 }]) expect(readPageMessage(data)).toBeNull()
  })

  it('passes on only a plain https link', () => {
    const link = (url: string) => readPageMessage({ moodPage: 1, link: url })
    expect(link('https://example.com/a?b=1')).toEqual({
      type: 'link',
      url: 'https://example.com/a?b=1',
      host: 'example.com'
    })
    for (const url of [
      'http://example.com',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'https://user:secret@example.com',
      'nonsense',
      `https://example.com/${'a'.repeat(3000)}`
    ])
      expect(link(url)).toBeNull()
  })
})

describe('emptyReason', () => {
  const read = { height: 300, view: 500, isDrawn: true, isBlocked: false, isLoaded: true }

  it('waits for the page to load before it calls it empty', () => {
    expect(emptyReason(null)).toBeNull()
    expect(emptyReason({ ...read, isDrawn: false, isLoaded: false })).toBeNull()
  })

  it('says why a page shows nothing', () => {
    expect(emptyReason({ ...read, isDrawn: false })).toBe('empty')
    expect(emptyReason({ ...read, isDrawn: false, isBlocked: true })).toBe('blocked')
    expect(emptyReason({ ...read, isBlocked: true })).toBeNull()
  })
})
