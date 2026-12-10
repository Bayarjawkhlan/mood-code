import { describe, expect, it } from 'vitest'
import type { Project } from '@/features/workspace/types'
import type { MemoryNote } from '@/lib/ipc'
import { buildTree, changedPaths, linkWikiLinks } from './tree'
import type { VaultView } from './types'

const note = (path: string, title: string, body = ''): MemoryNote => ({
  path,
  file: `/vault/${path}.md`,
  scope: path.split('/')[0] ?? path,
  title,
  label: `${title} label`,
  date: null,
  body,
  properties: [],
  byUser: false
})

const project = (name: string) => ({ id: name, name, path: `/p/${name}` }) as unknown as Project

const vault: VaultView = {
  notes: [
    note('me/coffee', 'Coffee', 'Black, no sugar.'),
    note('zeta/notes/2026-12-01-deploy', 'Deploy'),
    note('gone/notes/2026-12-01-old', 'Old'),
    note('alpha/notes/2026-12-02-tabs', 'Tabs', 'Two spaces.')
  ],
  changes: [],
  projects: { zeta: project('Apple'), alpha: project('Zebra'), empty: project('Middle') }
}

describe('buildTree', () => {
  it('lists About me and Notes first, then projects by name, then removed projects', () => {
    expect(buildTree(vault, '').map((folder) => folder.id)).toEqual(['me', 'notes', 'zeta', 'empty', 'alpha', 'gone'])
    const gone = buildTree(vault, '').find((folder) => folder.id === 'gone')
    expect(gone?.project).toBeNull()
  })

  it('filters by title, label and text, and hides folders with no match', () => {
    expect(buildTree(vault, 'sugar').map((folder) => folder.id)).toEqual(['me'])
    expect(buildTree(vault, 'DEPLOY label').map((folder) => folder.notes.map((match) => match.path))).toEqual([
      ['zeta/notes/2026-12-01-deploy']
    ])
    expect(buildTree(vault, 'nothing here')).toEqual([])
  })
})

describe('linkWikiLinks', () => {
  it('turns vault links into memory links and leaves other text alone', () => {
    expect(linkWikiLinks('See [[me/coffee]] and [[notes/x.md|the lesson]].')).toBe(
      'See [me/coffee](memory:me/coffee) and [the lesson](memory:notes/x).'
    )
    expect(linkWikiLinks('No [link] here.')).toBe('No [link] here.')
  })
})

describe('changedPaths', () => {
  it('keeps changes made after the last visit', () => {
    const change = (path: string, at: number) => ({
      id: path,
      at,
      kind: 'added' as const,
      label: path,
      path,
      threadId: null,
      canUndo: true
    })
    expect([...changedPaths([change('me/a', 5), change('me/b', 15)], 10)]).toEqual(['me/b'])
  })
})
