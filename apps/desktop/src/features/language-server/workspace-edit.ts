import type { EditStep } from '@/lib/ipc'
import { pathFromUri } from './protocol'
import type { LspFileEdit, LspTextEdit, LspWorkspaceEdit } from './types'

export type ServerEdit = {
  steps: Array<EditStep>
  // The version of an open file the server counted its places in, where it said so.
  versions: Map<string, number>
}

// A place this app has no file for keeps its address, so the report can name it.
const placeOf = (uri: string) => pathFromUri(uri) ?? uri

// A snippet or a choice of another version of the protocol has no text to put in.
const isPlainEdit = (edit: LspTextEdit) => typeof edit.newText === 'string' && edit.range !== undefined

const editStep = (uri: string, edits: ReadonlyArray<LspTextEdit>): EditStep => {
  if (!edits.every(isPlainEdit)) throw new Error(`Unknown kind of edit in ${placeOf(uri)}`)
  return { type: 'edit', path: placeOf(uri), edits: edits.map(({ range, newText }) => ({ range, newText })) }
}

const fileStep = (change: LspFileEdit): EditStep => {
  const { options } = change
  switch (change.kind) {
    case 'create':
      return {
        type: 'create',
        path: placeOf(change.uri),
        overwrite: options?.overwrite === true,
        ignoreIfExists: options?.ignoreIfExists === true
      }
    case 'rename':
      return {
        type: 'rename',
        from: placeOf(change.oldUri),
        to: placeOf(change.newUri),
        ignoreIfExists: options?.ignoreIfExists === true
      }
    case 'delete':
      return { type: 'delete', path: placeOf(change.uri), ignoreIfMissing: options?.ignoreIfNotExists === true }
    default:
      throw new Error(`Unknown kind of change: ${JSON.stringify(change)}`)
  }
}

export const serverEditOf = (edit: LspWorkspaceEdit | null | undefined): ServerEdit => {
  const versions = new Map<string, number>()
  if (!edit?.documentChanges) {
    const steps = Object.entries(edit?.changes ?? {}).map(([uri, edits]) => editStep(uri, edits))
    return { steps, versions }
  }
  const steps = edit.documentChanges.map((change) => {
    if ('kind' in change) return fileStep(change)
    const { uri, version } = change.textDocument
    if (typeof version === 'number') versions.set(placeOf(uri), version)
    return editStep(uri, change.edits)
  })
  return { steps, versions }
}

export const isEmptyEdit = ({ steps }: ServerEdit) =>
  steps.every((step) => step.type === 'edit' && step.edits.length === 0)

// The one file an edit is about, or null when it touches others or moves files.
export const onlyPath = ({ steps }: ServerEdit) => {
  const [first] = steps
  if (first?.type !== 'edit') return null
  return steps.every((step) => step.type === 'edit' && step.path === first.path) ? first.path : null
}

export const joinedEdits = (edits: ReadonlyArray<ServerEdit>): ServerEdit => ({
  steps: edits.flatMap((edit) => edit.steps),
  versions: new Map(edits.flatMap((edit) => [...edit.versions]))
})
