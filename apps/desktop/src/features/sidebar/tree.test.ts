import { describe, expect, it } from 'vitest'
import type { Project, Thread } from '@/features/workspace/types'
import { railNodes, summaryRing } from './tree'

const project = { id: 'p', name: 'app', path: '/p/app' } as unknown as Project

const thread = (id: string, extra: Partial<Thread> = {}) =>
  ({ id, title: id, turnStartedAt: null, unread: false, ...extra }) as unknown as Thread

const inTree = (id: string, path: string | null, extra: Partial<Thread> = {}) =>
  thread(id, { worktree: { base: 'main', branch: `mood/${path ?? id}`, path, root: path }, ...extra })

const childOf = (id: string, parentId: string, extra: Partial<Thread> = {}) =>
  thread(id, { parent: { threadId: parentId } as Thread['parent'], ...extra })

// `a` is a plain row, `[/w a b]` a branch row and `>` one step of sub-thread depth.
const shape = (nodes: ReturnType<typeof railNodes>) =>
  nodes.map((node) => {
    const row = ({ thread: item, depth }: { thread: Thread; depth: number }) => `${'>'.repeat(depth)}${item.id}`
    return node.kind === 'thread' ? row(node) : `[${node.worktree?.path ?? 'home'} ${node.rows.map(row).join(' ')}]`
  })

const shapeOf = (threads: Array<Thread>, grouping: Parameters<typeof railNodes>[3], of: Project | null = project) =>
  shape(railNodes(threads, of, 'p', grouping))

describe('railNodes', () => {
  const threads = [inTree('a', '/w'), thread('b'), inTree('c', '/w'), inTree('d', '/x')]

  it('groups a checkout with two threads when shared', () => {
    expect(shapeOf(threads, 'shared')).toEqual(['[/w a c]', 'b', 'd'])
  })

  it('groups every checkout when set to always, and nothing when set to never', () => {
    expect(shapeOf(threads, 'always')).toEqual(['[/w a c]', '[home b]', '[/x d]'])
    expect(shapeOf(threads, 'never')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('keeps a pending worktree on its own', () => {
    const pending = [inTree('a', null), inTree('b', null), thread('c')]
    expect(shapeOf(pending, 'always')).toEqual(['a', 'b', '[home c]'])
    expect(shapeOf(pending, 'shared')).toEqual(['a', 'b', 'c'])
  })

  it('has no row for a worktree nothing was done in, also not for a guest in it', () => {
    const worktree = { base: 'main', branch: 'x', path: '/w', root: '/w', start: 'c', unused: true as const }
    const unused = [thread('a', { worktree }), thread('b', { worktree }), thread('guest', { cwd: '/w' })]
    expect(shapeOf(unused, 'always')).toEqual(['a', 'b', 'guest'])
    expect(shapeOf(unused, 'shared')).toEqual(['a', 'b', 'guest'])
  })

  it('counts a thread for the project folder only when it runs there', () => {
    const elsewhere = [thread('a'), thread('b', { runsOn: 'env' }), thread('c', { cwd: '/other' })]
    expect(shapeOf(elsewhere, 'shared')).toEqual(['a', 'b', 'c'])
    expect(shapeOf([...elsewhere, thread('d', { cwd: '/p/app' })], 'shared')).toEqual(['[home a d]', 'b', 'c'])
  })

  it('places a branch row by its first thread, so a pinned or recent one lifts it', () => {
    const list = [inTree('pinned', '/w', { pinnedAt: 1 }), thread('b'), inTree('d', '/x'), inTree('old', '/w')]
    expect(shapeOf(list, 'shared')).toEqual(['[/w pinned old]', 'b', 'd'])
  })

  it('keeps sub-threads under their parent, whatever checkout they work in', () => {
    const list = [
      thread('b'),
      childOf('own', 'a', { worktree: { base: 'main', branch: 'x', path: '/sub', root: '/sub' } }),
      inTree('a', '/w'),
      childOf('shared', 'a', { cwd: '/w' })
    ]
    expect(shapeOf(list, 'shared')).toEqual(['b', '[/w a >own >shared]'])
    expect(shapeOf(list.slice(0, 3), 'shared')).toEqual(['b', 'a', '>own'])
  })

  it('lifts a branch row by its most recent sub-thread', () => {
    const list = [childOf('sub', 'a', { cwd: '/w' }), thread('b'), inTree('a', '/w')]
    expect(shapeOf(list, 'shared')).toEqual(['[/w a >sub]', 'b'])
  })

  it('never groups threads without a project', () => {
    expect(shapeOf([thread('a'), thread('b')], 'always', null)).toEqual(['a', 'b'])
  })
})

describe('summaryRing', () => {
  const idle = thread('idle')
  const unread = thread('unread', { unread: true })
  const running = thread('running', { turnStartedAt: 1 })

  it('shows the most urgent state', () => {
    const none = () => false
    expect(summaryRing([idle], none)).toBe('idle')
    expect(summaryRing([idle, unread], none)).toBe('doneUnread')
    expect(summaryRing([unread, running], none)).toBe('working')
    expect(summaryRing([running, unread, idle], (id) => id === 'idle')).toBe('needsYou')
  })
})
