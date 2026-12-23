import { ChangeSet } from '@codemirror/state'
import type { Text } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { editDoc, stateOfDoc, unsavedTexts } from '@/features/editor/buffers'
import { isInside } from '@/features/files/paths'
import { showChanges } from '@/features/search/changes'
import { ipc } from '@/lib/ipc'
import type { EditLabel, OpenText, PreparedEdits } from '@/lib/ipc'
import { withImportEdits } from './move-files'
import { openTexts, versionsAt } from './utils'
import { isEmptyEdit, onlyPath } from './workspace-edit'
import type { ServerEdit } from './workspace-edit'

export type EditRequest = {
  root: string
  server: string
  label: EditLabel
  // The file the edit was asked for in; an edit of nothing else is made in its editor at once.
  path: string
  // Every open text as it was when the server was asked.
  before: ReadonlyMap<string, Text>
  // A save cannot stop for a question, so an edit of other files is left out there.
  isQuiet?: boolean
  // What was asked for is no longer wanted: the answer came too late, or the user pressed Escape.
  signal?: AbortSignal
}

export type EditOutcome = 'applied' | 'shown' | 'nothing' | 'elsewhere'

export const staleText = () => t`The text changed while the language server was working. Try again.`

const pathsIn = ({ steps }: ServerEdit) => steps.map((step) => (step.type === 'rename' ? step.from : step.path))

const isStale = (edit: ServerEdit, { server, root, before }: EditRequest) => {
  const now = openTexts()
  const versions = versionsAt(server, root)
  return (
    pathsIn(edit).some((path) => now.get(path) !== before.get(path)) ||
    [...edit.versions].some(([path, version]) => versions.has(path) && versions.get(path) !== version)
  )
}

const unsavedUnder = (root: string): Array<OpenText> =>
  unsavedTexts()
    .filter(({ path }) => isInside(root, path))
    .map(({ path, text }) => ({ path, text }))

const isHere = ({ files, edits, ops, refused }: PreparedEdits, path: string) =>
  ops.length === 0 && refused.length === 0 && files.length === 1 && edits.length === 1 && edits[0]?.path === path

const nameOf = ({ kind, from }: EditLabel) => (kind === 'rename' ? from : null)

const applyHere = async (edit: ServerEdit, request: EditRequest, doc: Text) => {
  const texts = [{ path: request.path, text: doc.toString() }]
  const prepared = await ipc.editsPrepare(request.root, edit.steps, null, texts)
  const [own] = prepared.edits
  if (request.signal?.aborted) return 'nothing'
  if (!own) {
    if (prepared.files.length > 0) throw new Error(t`The language server’s change does not fit the text.`)
    return 'nothing'
  }
  // Some servers answer with the same text again when there is nothing to do.
  if (ChangeSet.of(own.edits, doc.length).apply(doc).eq(doc)) return 'nothing'
  if (!editDoc(request.path, doc, own.edits)) throw new Error(staleText())
  return 'applied'
}

export const applyServerEdit = async (answer: ServerEdit, request: EditRequest): Promise<EditOutcome> => {
  const { path, root, label } = request
  const edit = await withImportEdits(root, answer, request.signal ?? new AbortController().signal)
  if (isEmptyEdit(edit) || request.signal?.aborted) return 'nothing'
  if (isStale(edit, request)) throw new Error(staleText())
  const doc = request.before.get(path)
  if (stateOfDoc(path)?.readOnly && onlyPath(edit) === path) throw new Error(t`This file is open for reading only.`)
  if (doc && onlyPath(edit) === path) return applyHere(edit, request, doc)
  if (request.isQuiet) return 'elsewhere'
  const prepared = await ipc.editsPrepare(root, edit.steps, nameOf(label), unsavedUnder(root))
  // The server may know the project by another path, so only now it is sure that this file is all there is.
  if (doc && isHere(prepared, path)) return applyHere(edit, request, doc)
  if (request.signal?.aborted) return 'nothing'
  if (prepared.files.length + prepared.ops.length + prepared.refused.length === 0) return 'nothing'
  showChanges(root, label, prepared)
  return 'shown'
}
