import '@/lib/page-stub'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSettings } from '@/features/settings/store'
import { useEditor } from './store'
import { movedId, tidied } from './tabs'
import type { EditorTab } from './types'

const store = () => useEditor.getState()

const first = () => {
  const [group] = store().groups
  if (!group) throw new Error('no group')
  return group
}

const shown = () =>
  first()
    .tabs.map((tab) => `${tab.isPinned ? '!' : ''}${tab.name}${tab.isPreview ? '?' : ''}`)
    .join(' ')

const ref = (name: string) => ({ groupId: first().id, tabId: `/p/${name}` })

const look = (...names: ReadonlyArray<string>) => {
  for (const name of names) store().openFile(`/p/${name}`, { isPreview: true })
}

const open = (...names: ReadonlyArray<string>) => {
  for (const name of names) store().openFile(`/p/${name}`)
}

beforeEach(() => {
  useEditor.setState({
    groups: [{ id: 'one', tabs: [], activeId: null }],
    focusedGroupId: 'one',
    activePath: null,
    dirty: {},
    diskChanges: {},
    languages: {},
    closed: []
  })
  useSettings.setState({ editorPreviewTabs: true })
})

describe('preview tabs', () => {
  it('take the place of the preview before them', () => {
    open('a')
    look('b')
    open('c')
    look('d', 'e')
    expect(shown()).toBe('a e? c')
    expect(store().activePath).toBe('/p/e')
  })

  it('stay once they are edited, and never lose unsaved text', () => {
    look('a')
    store().setDirty('/p/a', true)
    expect(shown()).toBe('a')
    look('b')
    expect(shown()).toBe('a b?')
    // Even if the mark were still there, unsaved text and an open question keep the tab.
    useEditor.setState({ dirty: { '/p/b': true } })
    look('c')
    expect(shown()).toBe('a b c?')
    store().setDiskChange('/p/c', { kind: 'gone', author: null, canMerge: false, isComparing: false, saves: 0 })
    look('d')
    expect(shown()).toBe('a b c d?')
  })

  it('stay when they are opened for good, kept or pinned', () => {
    look('a')
    open('a')
    look('b')
    store().keepTab(ref('b'))
    look('c')
    store().setPinned(ref('c'), true)
    look('d')
    expect(shown()).toBe('!c a b d?')
  })

  it('leave an open tab as it is', () => {
    open('a', 'b')
    look('a')
    expect(shown()).toBe('a b')
    expect(store().activePath).toBe('/p/a')
  })

  it('forget the choices of the file they replace', () => {
    look('a')
    store().setLanguage('/p/a', 'Rust')
    look('b')
    expect(store().languages).toEqual({})
  })

  it('can be turned off', () => {
    useSettings.setState({ editorPreviewTabs: false })
    look('a', 'b')
    expect(shown()).toBe('a b')
  })

  it('count for each group on its own', () => {
    look('a')
    store().transferTab(ref('a'), { groupId: 'two', side: 'right' }, 'copy')
    look('b', 'c')
    expect(store().groups.map((group) => group.tabs.map((tab) => tab.name))).toEqual([['a'], ['a', 'c']])
  })
})

describe('pinned tabs', () => {
  it('stay left of the others, in the order they were pinned', () => {
    open('a', 'b', 'c')
    store().setPinned(ref('c'), true)
    store().setPinned(ref('b'), true)
    expect(shown()).toBe('!c !b a')
    store().setPinned(ref('c'), false)
    expect(shown()).toBe('!b c a')
  })

  it('cannot be dragged behind the others, nor the others before them', () => {
    open('a', 'b', 'c')
    store().setPinned(ref('a'), true)
    store().transferTab(ref('c'), { groupId: 'one', index: 0 }, 'move')
    expect(shown()).toBe('!a c b')
    const { groups } = store()
    store().transferTab(ref('a'), { groupId: 'one', index: 2 }, 'move')
    expect(shown()).toBe('!a c b')
    store().transferTab(ref('c'), { groupId: 'one', index: 0 }, 'move')
    expect(store().groups).toBe(groups)
  })
})

describe('reopening', () => {
  it('brings tabs back to where they were, pins too', () => {
    open('a', 'b', 'c', 'd')
    store().setPinned(ref('a'), true)
    store().removeTabs([ref('a'), ref('c')])
    expect(shown()).toBe('b d')
    store().reopenClosed()
    expect(shown()).toBe('b c d')
    store().reopenClosed()
    expect(shown()).toBe('!a b c d')
    store().removeTabs([ref('a'), ref('b'), ref('c'), ref('d')])
    for (let count = 0; count < 4; count++) store().reopenClosed()
    expect(shown()).toBe('!a b c d')
  })

  it('brings a closed preview back to stay', () => {
    look('a')
    store().removeTabs([ref('a')])
    store().reopenClosed()
    look('b')
    expect(shown()).toBe('a b?')
  })
})

it('reads tabs that break the rules', () => {
  const tab = (name: string, marks: Partial<EditorTab>): EditorTab => ({
    kind: 'file',
    id: name,
    path: name,
    name,
    ...(marks.isPreview && { isPreview: true }),
    ...(marks.isPinned && { isPinned: true })
  })
  const read = tidied([
    tab('a', { isPreview: true }),
    tab('b', { isPreview: true }),
    tab('c', { isPreview: true, isPinned: true })
  ])
  expect(read.map(({ name, isPreview, isPinned }) => [name, isPreview ?? false, isPinned ?? false])).toEqual([
    ['c', false, true],
    ['a', true, false],
    ['b', false, false]
  ])
})

describe('the id of a tab whose file moved', () => {
  it('keeps what a compare tab is compared with', () => {
    const moved = (id: string) => movedId({ kind: 'diff', id, path: '/p/a.ts' }, '/p/b.ts')
    expect(moved('versus main:/p/a.ts')).toBe('versus main:/p/b.ts')
    expect(moved('compare /p/c.ts:/p/a.ts')).toBe('compare /p/c.ts:/p/b.ts')
    expect(moved('diff:/p/a.ts')).toBe('diff:/p/b.ts')
  })
})
