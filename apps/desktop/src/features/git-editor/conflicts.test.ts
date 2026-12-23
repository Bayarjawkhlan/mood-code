import { describe, expect, it } from 'vitest'
import { keptLines, nextConflict, parseConflicts } from './conflicts'

const TEXT = `top
<<<<<<< HEAD
our 1
our 2
=======
their 1
>>>>>>> feature/x
between
<<<<<<< ours
a
||||||| 1234567
base
=======
>>>>>>> theirs
end`.split('\n')

describe('parseConflicts', () => {
  it('finds both sides and their names', () => {
    expect(parseConflicts(TEXT)).toEqual([
      { start: 1, base: null, middle: 4, end: 6, ours: 'HEAD', theirs: 'feature/x' },
      { start: 8, base: 10, middle: 12, end: 13, ours: 'ours', theirs: 'theirs' }
    ])
  })

  it('takes no half conflict and no heading for one', () => {
    for (const text of [
      'Title\n=======\n>>>>>>> quoted',
      '<<<<<<< HEAD\na\n=======\nb',
      '<<<<<<<< x\n=======\n>>>>>>> y',
      '<<<<<<< a\n>>>>>>> b\n======='
    ])
      expect(parseConflicts(text.split('\n'))).toEqual([])
  })

  it('starts again at a second start', () => {
    const [only, ...rest] = parseConflicts('<<<<<<< a\n<<<<<<< b\nx\n=======\ny\n>>>>>>> c'.split('\n'))
    expect([only?.start, rest.length]).toEqual([1, 0])
  })
})

describe('keptLines', () => {
  it('keeps a side without the markers and the base', () => {
    const [first, second] = parseConflicts(TEXT)
    if (!first || !second) throw new Error('no conflicts')
    expect(keptLines(TEXT, first, 'ours')).toEqual(['our 1', 'our 2'])
    expect(keptLines(TEXT, first, 'theirs')).toEqual(['their 1'])
    expect(keptLines(TEXT, first, 'both')).toEqual(['our 1', 'our 2', 'their 1'])
    expect(keptLines(TEXT, second, 'ours')).toEqual(['a'])
    expect(keptLines(TEXT, second, 'theirs')).toEqual([])
  })
})

describe('nextConflict', () => {
  it('goes on until there is none', () => {
    const all = parseConflicts(TEXT)
    expect(nextConflict(all, 0, 1)?.start).toBe(1)
    expect(nextConflict(all, 1, 1)?.start).toBe(8)
    expect(nextConflict(all, 8, 1)).toBeNull()
    expect(nextConflict(all, 8, -1)?.start).toBe(1)
    expect(nextConflict(all, 3, -1)).toBeNull()
  })
})
