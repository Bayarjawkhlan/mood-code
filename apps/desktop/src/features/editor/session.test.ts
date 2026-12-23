import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import { parseSession } from './session'

const file = (path: string) => ({ kind: 'file', id: path, path, name: 'x' })

describe('parseSession', () => {
  it('reads nothing from a damaged file', () => {
    const empty = {
      key: null,
      isOpen: false,
      focused: 0,
      groups: [],
      closed: [],
      recent: [],
      encodings: {},
      languages: {},
      indents: {}
    }
    for (const raw of [null, 'x', 4, [], { groups: 'x', closed: {} }, { groups: [null, {}, { tabs: [{}] }] }]) {
      expect(parseSession(raw)).toEqual(empty)
    }
  })

  it('keeps what it can read', () => {
    const { groups } = parseSession({
      groups: [
        {
          tabs: [file('/a.ts'), { kind: 'file' }, file('/a.ts'), { kind: 'diff', id: 'diff:/b.ts', path: '/b.ts' }],
          activeId: '/gone.ts',
          positions: {
            '/a.ts': { ranges: [[1, 2], ['x', 3], 7], folds: null, scroll: { pos: 10 } },
            '/other.ts': { ranges: [] }
          }
        }
      ]
    })
    expect(groups).toEqual([
      {
        tabs: [{ kind: 'file', id: '/a.ts', path: '/a.ts', name: 'a.ts' }],
        activeId: '/a.ts',
        positions: { '/a.ts': { ranges: [[1, 2]], folds: [], scroll: { pos: 10, offset: 0 } } }
      }
    ])
  })

  it('opens no more groups than the editor has', () => {
    const groups = ['/a', '/b', '/c'].map((path) => ({ tabs: [file(path)], activeId: path }))
    expect(parseSession({ groups }).groups).toHaveLength(2)
  })
})
