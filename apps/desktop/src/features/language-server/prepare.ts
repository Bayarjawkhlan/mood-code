import { unsavedTexts } from '@/features/editor/buffers'
import { isInside } from '@/features/files/paths'
import { ipc } from '@/lib/ipc'
import type { EditStep, PreparedEdits, Refusal } from '@/lib/ipc'
import { openTexts } from './utils'

const withLocked = (prepared: PreparedEdits, paths: ReadonlySet<string>, reason: Refusal): PreparedEdits => ({
  ...prepared,
  files: prepared.files.map((file) =>
    paths.has(file.path) ? { ...file, count: 0, matches: [], locked: reason } : file
  ),
  edits: prepared.edits.filter(({ path }) => !paths.has(path))
})

export const prepareEdits = async (root: string, steps: Array<EditStep>, name: string | null) => {
  const texts = unsavedTexts()
    .filter(({ path }) => isInside(root, path))
    .map(({ path, text }) => ({ path, text }))
  const known = openTexts()
  // No server has the unsaved text of a diff, or of a tab that has not loaded yet: it counted in the text on disk.
  const unknown = texts.filter(({ path, text }) => known.get(path)?.toString() !== text)
  const prepared = await ipc.editsPrepare(root, steps, name, texts)
  return withLocked(prepared, new Set(unknown.map(({ path }) => path)), { type: 'unsaved' })
}
