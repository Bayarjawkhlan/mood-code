import { describe, expect, it } from 'vitest'
import type { LspWorkspaceEdit } from './types'
import { isEmptyEdit, onlyPath, serverEditOf } from './workspace-edit'

const at = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to }
})

describe('serverEditOf', () => {
  it('reads the plain form, with odd letters in a path', () => {
    const edits = [{ range: at(0, 0, 3), newText: 'b' }]
    const edit = serverEditOf({ changes: { 'file:///p/a%20%23.ts': edits } })
    expect(edit.steps).toEqual([{ type: 'edit', path: '/p/a #.ts', edits }])
    expect(onlyPath(edit)).toBe('/p/a #.ts')
  })

  it('prefers the ordered form and keeps its order and versions', () => {
    const text = [{ range: at(0, 0, 3), newText: 'b', annotationId: 'x' }]
    const edit: LspWorkspaceEdit = {
      changes: { 'file:///p/other.ts': [] },
      documentChanges: [
        { kind: 'create', uri: 'file:///p/new.ts', options: { ignoreIfExists: true } },
        { textDocument: { uri: 'file:///p/new.ts', version: null }, edits: text },
        { kind: 'rename', oldUri: 'file:///p/a.ts', newUri: 'file:///p/b.ts' },
        { textDocument: { uri: 'file:///p/b.ts', version: 4 }, edits: text },
        { kind: 'delete', uri: 'file:///p/c.ts', options: { ignoreIfNotExists: true } }
      ]
    }
    const { steps, versions } = serverEditOf(edit)
    expect(steps.map((step) => step.type)).toEqual(['create', 'edit', 'rename', 'edit', 'delete'])
    expect(steps[1]).toEqual({ type: 'edit', path: '/p/new.ts', edits: [{ range: at(0, 0, 3), newText: 'b' }] })
    expect(steps[4]).toMatchObject({ ignoreIfMissing: true })
    expect([...versions]).toEqual([['/p/b.ts', 4]])
    expect(onlyPath(serverEditOf(edit))).toBeNull()
  })

  it('refuses what it does not know instead of leaving it out', () => {
    const snippet = { range: at(0, 0, 0), snippet: { value: '$0' } }
    const edit = { documentChanges: [{ textDocument: { uri: 'file:///p/a.ts' }, edits: [snippet] }] }
    expect(() => serverEditOf(edit as unknown as LspWorkspaceEdit)).toThrow('/p/a.ts')
    expect(() => serverEditOf({ documentChanges: [{ kind: 'link' }] } as unknown as LspWorkspaceEdit)).toThrow('link')
  })

  it('knows an edit that changes nothing', () => {
    expect(isEmptyEdit(serverEditOf(null))).toBe(true)
    expect(isEmptyEdit(serverEditOf({ changes: { 'file:///p/a.ts': [] } }))).toBe(true)
  })
})
