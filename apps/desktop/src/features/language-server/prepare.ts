import type { Text } from '@codemirror/state'
import { unsavedTexts } from '@/features/editor/buffers'
import { isInside } from '@/features/files/paths'
import { ipc } from '@/lib/ipc'
import type { EditStep, PreparedEdits, Refusal } from '@/lib/ipc'
import { changedSince } from './stale'
import { openTexts } from './utils'

const withLocked = (prepared: PreparedEdits, paths: ReadonlySet<string>, reason: Refusal): PreparedEdits => ({
  ...prepared,
  files: prepared.files.map((file) =>
    paths.has(file.path) ? { ...file, count: 0, matches: [], locked: reason } : file
  ),
  edits: prepared.edits.filter(({ path }) => !paths.has(path))
})

type Question = { before: ReadonlyMap<string, Text>; outdated?: ReadonlyArray<string> }

// The paths are compared as Rust gives them back: a server may name a file of the project in another way than its tab.
export const prepareEdits = async (
  root: string,
  steps: Array<EditStep>,
  name: string | null,
  { before, outdated = [] }: Question
) => {
  const texts = unsavedTexts()
    .filter(({ path }) => isInside(root, path))
    .map(({ path, text }) => ({ path, text }))
  const known = openTexts()
  // No server has the unsaved text of a diff, or of a tab that has not loaded yet: it counted in the text on disk.
  const unknown = texts.filter(({ path, text }) => known.get(path)?.toString() !== text)
  const changed = [...changedSince(before), ...outdated]
  const prepared = await ipc.editsPrepare(root, steps, name, texts)
  const fitting = withLocked(prepared, new Set(unknown.map(({ path }) => path)), { type: 'unsaved' })
  return withLocked(fitting, new Set(changed), { type: 'changed' })
}
