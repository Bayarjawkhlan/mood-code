import { describe, expect, it } from 'vitest'
import { closeTarget } from './close-target'
import type { EditorGroup, EditorTab } from './types'

const tab = (path: string): EditorTab => ({ kind: 'file', id: path, path, name: path.slice(1) })

const group = (id: string, paths: Array<string>, activeId: string | null = paths[0] ?? null): EditorGroup => ({
  id,
  tabs: paths.map(tab),
  activeId
})

describe('closeTarget', () => {
  it('closes the active tab of the focused group', () => {
    const groups = [group('left', ['/a', '/b'], '/b'), group('right', ['/c'])]
    expect(closeTarget(groups, 'left', true)).toEqual({ kind: 'tab', ref: { groupId: 'left', tabId: '/b' } })
    expect(closeTarget(groups, 'right', false)).toEqual({ kind: 'tab', ref: { groupId: 'right', tabId: '/c' } })
  })

  it('leaves a pinned tab for one that is not pinned', () => {
    const pinned = { ...tab('/a'), isPinned: true }
    const mixed = { ...group('left', ['/b', '/c']), tabs: [pinned, tab('/b'), tab('/c')], activeId: '/a' }
    expect(closeTarget([mixed], 'left', true)).toEqual({ kind: 'leave', to: { groupId: 'left', tabId: '/b' } })
    expect(closeTarget([{ ...mixed, tabs: [pinned] }], 'left', true)).toBeNull()
  })

  it('closes an empty focused group while another group has tabs', () => {
    expect(closeTarget([group('left', []), group('right', ['/c'])], 'left', true)).toEqual({
      kind: 'group',
      groupId: 'left'
    })
  })

  it('closes the window when no group has a tab left', () => {
    expect(closeTarget([group('only', [])], 'only', true)).toEqual({ kind: 'window' })
    expect(closeTarget([group('left', []), group('right', [])], 'left', true)).toEqual({
      kind: 'group',
      groupId: 'left'
    })
  })

  it('closes an empty group in the main window but never the window', () => {
    expect(closeTarget([group('only', [])], 'only', false)).toBeNull()
    expect(closeTarget([group('left', []), group('right', ['/c'])], 'left', false)).toEqual({
      kind: 'group',
      groupId: 'left'
    })
  })
})
