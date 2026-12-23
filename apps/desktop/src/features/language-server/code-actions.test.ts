import { describe, expect, it } from 'vitest'
import { asAction, canRun, fixKey, inMenuOrder, isForAllTitle, isOfKind, mergedFixes } from './code-actions'
import type { LspTextEdit } from './types'

const edit = (line: number, from: number, to: number, newText: string): LspTextEdit => ({
  range: { start: { line, character: from }, end: { line, character: to } },
  newText
})

describe('code actions', () => {
  it('matches a kind by whole parts', () => {
    expect(isOfKind('source.fixAll.eslint', 'source.fixAll')).toBe(true)
    expect(isOfKind('source.fixAllways', 'source.fixAll')).toBe(false)
    expect(isOfKind(undefined, 'quickfix')).toBe(false)
  })

  it('offers only what can be done here', () => {
    const bare = asAction({ title: 'Do it', command: 'server.do', arguments: [1] })
    expect(bare.command).toEqual({ title: 'Do it', command: 'server.do', arguments: [1] })
    expect(canRun(bare, ['server.do'], false)).toBe(true)
    expect(canRun(bare, [], true)).toBe(false)
    expect(canRun({ title: 'Later', data: 1 }, [], true)).toBe(true)
    expect(canRun({ title: 'Later', data: 1 }, [], false)).toBe(false)
    expect(canRun({ title: 'No', edit: {}, disabled: { reason: 'x' } }, [], true)).toBe(false)
  })

  it('puts the preferred fix first and each title once', () => {
    const items = [
      { title: 'Sort', kind: 'source.organizeImports' },
      { title: 'Extract', kind: 'refactor.extract' },
      { title: 'Other', kind: 'quickfix' },
      { title: 'Best', kind: 'quickfix', isPreferred: true },
      { title: 'Other', kind: 'quickfix' }
    ].map((action) => ({ action }))
    expect(inMenuOrder(items).map(({ action }) => action.title)).toEqual(['Best', 'Other', 'Extract', 'Sort'])
  })

  it('tells one kind of fix from another whatever it names', () => {
    expect(fixKey("Remove unused 'a'")).toBe(fixKey("Remove unused 'total'"))
    expect(fixKey('Import `HashMap` from 2 places')).toBe(fixKey('Import `Arc` from 3 places'))
    expect(fixKey("Remove unused 'a'")).not.toBe(fixKey("Prefix 'a' with an underscore"))
  })

  it('merges fixes that do not touch each other', () => {
    const line = edit(0, 0, 0, "import { a } from 'a'\n")
    const fixes = [[line, edit(4, 0, 2, 'x')], [line, edit(5, 0, 2, 'y')], [edit(4, 1, 3, 'z')], [edit(4, 2, 4, 'w')]]
    const { edits, done } = mergedFixes(fixes)
    expect(done).toBe(3)
    expect(edits.map((item) => item.newText)).toEqual([line.newText, 'x', 'y', 'w'])
  })

  it('knows a fix the server itself makes everywhere', () => {
    expect(isForAllTitle('Delete all unused declarations')).toBe(true)
    expect(isForAllTitle("Remove unused declaration for: 'all'")).toBe(false)
    expect(isForAllTitle('Install the package')).toBe(false)
  })
})
