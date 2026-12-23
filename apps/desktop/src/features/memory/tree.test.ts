import { describe, expect, it } from 'vitest'
import type { Project } from '@/features/workspace/types'
import type { MemoryNote } from '@/lib/ipc'
import { buildTree, changedPaths, isNotePath, remarkWikiLinks, soulFolder, soulLines, withOwnerName } from './tree'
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

describe('souls', () => {
  it('knows a project’s soul from a bot’s and from other notes', () => {
    expect(soulFolder('mood-code/SOUL')).toBe('mood-code')
    expect(['bots/SOUL', 'bots/zuzu/SOUL', 'me/SOUL', 'app/notes/SOUL', 'app/soul'].map(soulFolder)).toEqual(
      Array(5).fill(null)
    )
  })

  it('puts the soul first in its folder', () => {
    const notes = [...vault.notes, note('alpha/SOUL', 'Zebra')]
    const alpha = buildTree({ ...vault, notes }, '').find((folder) => folder.id === 'alpha')
    expect(alpha?.notes.map((entry) => entry.path)).toEqual(['alpha/SOUL', 'alpha/notes/2026-12-02-tabs'])
  })

  it('shows the text of the first part only', () => {
    expect(soulLines('## What it is\n\nA shop.\nFor Teka.\n\n## From you\n\nMine.')).toEqual(['A shop.', 'For Teka.'])
    expect(soulLines('')).toEqual([])
  })
})

describe('withOwnerName', () => {
  const owners = { bots: { zuzu: 'Zuzuula' }, projects: { 'mood-code': 'Mood Code' } }
  const named = (path: string, title: string, label = title) => {
    const shown = withOwnerName({ path, title, label }, owners, {
      memoryOf: (name) => `${name}’s memory`,
      soulOf: (name) => `${name}’s soul`
    })
    return [shown.title, shown.label]
  }

  it('says whose memory a bot file is', () => {
    expect(named('bots/zuzu/MEMORY', 'Memory')).toEqual(['Zuzuula’s memory', 'zuzu/MEMORY.md'])
    expect(named('bots/zuzu/SOUL', 'Old name')).toEqual(['Zuzuula', 'zuzu/SOUL.md'])
    expect(named('bots/zuzu/memory/refunds', 'Refunds')).toEqual(['Refunds', 'zuzu/memory/refunds.md'])
  })

  it('falls back to the folder of a bot that is gone, and keeps a label someone wrote', () => {
    expect(named('bots/moss/MEMORY', 'Memory')).toEqual(['moss’s memory', 'moss/MEMORY.md'])
    expect(named('bots/moss/SOUL', 'Moss')).toEqual(['Moss', 'moss/SOUL.md'])
    expect(named('bots/zuzu/MEMORY', 'Memory', 'Refund rules')).toEqual(['Zuzuula’s memory', 'Refund rules'])
  })

  it('says whose soul a project file is, with the file under it', () => {
    expect(named('mood-code/SOUL', 'Old name', 'An editor')).toEqual(['Mood Code’s soul', 'mood-code/SOUL.md'])
    expect(named('gone/SOUL', 'Gone app')).toEqual(['Gone app’s soul', 'gone/SOUL.md'])
  })

  it('leaves other notes alone', () => {
    expect(named('me/coffee', 'Memory')).toEqual(['Memory', 'Memory'])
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
