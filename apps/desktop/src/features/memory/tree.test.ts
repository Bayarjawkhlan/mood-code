import { describe, expect, it } from 'vitest'
import type { Project } from '@/features/workspace/types'
import type { MemoryNote } from '@/lib/ipc'
import { buildTree, changedPaths, isNotePath, remarkWikiLinks } from './tree'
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
  projects: { zeta: project('Apple'), alpha: project('Zebra'), empty: project('Middle') },
  graph: { notes: [], lines: [], missing: [] }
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

describe('remarkWikiLinks', () => {
  const link = (url: string, value: string) => ({ type: 'link', url, children: [{ type: 'text', value }] })
  const render = (value: string) => {
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value }] }] }
    remarkWikiLinks((path) => (path === 'me/coffee' ? 'Coffee' : undefined))(tree)
    return tree.children[0]?.children
  }

  it('turns vault links into memory links, named by title unless the note says otherwise', () => {
    expect(render('See [[me/coffee]], [[notes/x.md|the lesson]] and [[y#Part]].')).toEqual([
      { type: 'text', value: 'See ' },
      link('memory:me%2Fcoffee', 'Coffee'),
      { type: 'text', value: ', ' },
      link('memory:notes%2Fx', 'the lesson'),
      { type: 'text', value: ' and ' },
      link('memory:y', 'y#Part'),
      { type: 'text', value: '.' }
    ])
    expect(render('No [link] here, [[]] [[#here]].')).toEqual([
      { type: 'text', value: 'No [link] here, [[]] [[#here]].' }
    ])
  })

  it('leaves code alone', () => {
    const tree = { type: 'root', children: [{ type: 'inlineCode', value: '[[me/coffee]]' }] }
    remarkWikiLinks(() => undefined)(tree)
    expect(tree.children).toEqual([{ type: 'inlineCode', value: '[[me/coffee]]' }])
  })
})

describe('isNotePath', () => {
  it('accepts only relative Markdown files', () => {
    expect(['x.md', '../a/b.md#part', 'a%20b.MD'].every(isNotePath)).toBe(true)
    expect(['https://x.dev/a.md', '/a.md', '#a.md', 'a.txt', 'mailto:a.md'].some(isNotePath)).toBe(false)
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
