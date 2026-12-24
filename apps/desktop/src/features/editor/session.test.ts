import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import { parseSession, tabsToKeep } from './session'
import { useEditor } from './store'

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
      indents: {},
      bookmarks: {}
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

  it('brings back preview and pinned tabs, and closed ones from before their place was kept', () => {
    const { groups, closed } = parseSession({
      groups: [
        {
          tabs: [
            { ...file('/a'), isPreview: true },
            { ...file('/b'), isPinned: true }
          ],
          activeId: '/a'
        }
      ],
      closed: [file('/c'), { tab: { ...file('/d'), isPinned: true }, index: 2 }, { index: 1 }]
    })
    expect(groups[0]?.tabs).toEqual([
      { kind: 'file', id: '/b', path: '/b', name: 'b', isPinned: true },
      { kind: 'file', id: '/a', path: '/a', name: 'a', isPreview: true }
    ])
    expect(closed).toEqual([
      { tab: { kind: 'file', id: '/c', path: '/c', name: 'c' }, index: Number.MAX_SAFE_INTEGER },
      { tab: { kind: 'file', id: '/d', path: '/d', name: 'd', isPinned: true }, index: 2 }
    ])
  })

  it('keeps bookmarks of the files used last, and none of deleted ones', () => {
    const { setBookmarks, dropBookmarks } = useEditor.getState()
    for (let index = 0; index < 201; index++) setBookmarks(`/p/${index}`, [{ line: 1, text: 'x' }])
    setBookmarks('/p/1', [{ line: 2, text: 'y' }])
    setBookmarks('/p/new', [{ line: 1, text: 'x' }])
    const kept = Object.keys(useEditor.getState().bookmarks)
    expect(kept).toHaveLength(200)
    expect(kept.slice(-2)).toEqual(['/p/1', '/p/new'])
    dropBookmarks((path) => path !== '/p/1')
    expect(Object.keys(useEditor.getState().bookmarks)).toEqual(['/p/1'])
  })

  it('brings back bookmarks', () => {
    const bookmarks = { '/a': [{ line: 3, text: 'x' }, { line: 0 }, 'y', { line: 5 }], '/b': [], '/c': 1 }
    expect(parseSession({ bookmarks }).bookmarks).toEqual({
      '/a': [
        { line: 3, text: 'x' },
        { line: 5, text: '' }
      ]
    })
  })

  it('opens no more groups than the editor has', () => {
    const groups = ['/a', '/b', '/c'].map((path) => ({ tabs: [file(path)], activeId: path }))
    expect(parseSession({ groups }).groups).toHaveLength(2)
  })

  it('drops a compare tab with an unreadable side instead of letting it edit the file', () => {
    const tab = { kind: 'diff', id: 'versus main:/a.ts', path: '/a.ts', root: '/', relativePath: 'a.ts', name: 'a.ts' }
    const original = { rev: 'main', label: 'main', name: 'a.ts' }
    const read = (versus: unknown) => parseSession({ groups: [{ tabs: [{ ...tab, versus }] }] }).groups[0]?.tabs ?? []
    expect(read({ root: '/', original, modified: null })).toMatchObject([{ versus: { original, modified: null } }])
    expect(read({ root: '/', original, modified: { rev: 3 } })).toEqual([])
    expect(read({ root: '/', original })).toEqual([])
  })
})

describe('tabsToKeep', () => {
  it('keeps the unsaved files of excerpts as tabs of their own', () => {
    const own = { kind: 'file', id: '/a.ts', path: '/a.ts', name: 'a.ts' } as const
    const excerpts = { kind: 'excerpts', id: 'e', name: 'Search: x', files: ['/a.ts', '/b.ts', '/c.ts'] } as const
    const kept = tabsToKeep([excerpts, own], { '/a.ts': true, '/b.ts': true, '/c.ts': false })
    expect(kept.map(({ id }) => id)).toEqual(['/a.ts', '/b.ts'])
  })
})
