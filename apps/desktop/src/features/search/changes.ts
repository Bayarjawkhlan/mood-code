import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { focusDoc, unsavedTexts } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { tabsUnder } from '@/features/editor/tabs'
import { followMoves } from '@/features/files/moves'
import { useLayout } from '@/features/shell/store'
import { ipc } from '@/lib/ipc'
import type { EditLabel, PreparedEdits, ReplacePreview, TextEdit } from '@/lib/ipc'
import { isTicked, tickedIn } from './results'
import { useSearch } from './store'
import type { ChangesPlan, Ticks } from './types'
import { applyOpenEdits, forget, refreshAfter, unsavedIn } from './utils'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const canApply = ({ prepared, ticks, isWriting }: ChangesPlan) =>
  !isWriting &&
  prepared.refused.length === 0 &&
  (prepared.ops.length > 0 || prepared.files.some((file) => tickedIn(file, ticks) > 0))

export const showChanges = (root: string, label: EditLabel, prepared: PreparedEdits) => {
  useSearch.setState({
    changes: { root, label, prepared, ticks: {}, collapsed: new Set(), isWriting: false },
    places: null,
    report: null
  })
  useLayout.getState().showRightSidebar('search')
}

export const closeChanges = () => {
  useSearch.setState({ changes: null })
  const { activePath } = useEditor.getState()
  if (activePath) focusDoc(activePath)
}

// The edits of a file that are ticked; `files` and `edits` name them by the same place.
export const tickedEdits = ({ files, edits }: PreparedEdits, ticks: Ticks) =>
  edits.flatMap((own) => {
    const file = files.find(({ path }) => path === own.path)
    if (!file) return []
    const picked = own.edits.filter((_, index) => isTicked(file, index, ticks))
    return picked.length > 0 ? [{ ...own, edits: picked }] : []
  })

// Everything goes through the engine that replaces in files, which writes, keeps the undo and says what it left out.
export const writeChanges = async (
  root: string,
  label: EditLabel,
  { files, ops }: { files: PreparedEdits['edits']; ops: PreparedEdits['ops'] }
) => {
  const unsaved = unsavedIn(root)
  const report = await ipc.editsApply(
    root,
    label,
    files,
    ops,
    unsaved.map(({ path, text }) => ({ path, text }))
  )
  const missed = applyOpenEdits(report.open, unsaved)
  const refused = missed.map((file) => file.path)
  await forget(root, report.id, refused)
  followMoves(report.moved ?? [])
  if (report.deleted?.length) useEditor.getState().removeTabs(tabsUnder(useEditor.getState().groups, report.deleted))
  const open = report.open.filter(({ path }) => !refused.includes(path))
  const matches =
    report.written.reduce((total, file) => total + file.changes, 0) +
    open.reduce((total, file) => total + file.edits.length, 0)
  const left = [...report.left, ...missed]
  const count = (report.moved?.length ?? 0) + (report.created?.length ?? 0) + (report.deleted?.length ?? 0)
  useSearch.setState({
    report: {
      kind: 'changed',
      root,
      label,
      report: { ...report, open, left },
      matches,
      files: report.written.length + open.length + count,
      undoIds: report.id === null ? [] : [report.id]
    }
  })
  const paths = [...report.written, ...open, ...left].map((file) => file.path)
  await refreshAfter(root, [...paths, ...(report.created ?? []), ...(report.deleted ?? [])])
  return { left, matches }
}

export const applyChanges = async () => {
  const { changes } = useSearch.getState()
  if (!changes || !canApply(changes)) return
  const { root, label, prepared, ticks } = changes
  const locked = prepared.files.flatMap(({ path, locked: reason }) => (reason ? [{ path, reason }] : []))
  useSearch.setState({ changes: { ...changes, isWriting: true } })
  try {
    await writeChanges(root, label, { files: tickedEdits(prepared, ticks), ops: prepared.ops })
    useSearch.setState(({ report }) => ({
      changes: null,
      ...(report?.kind === 'changed' && {
        report: { ...report, report: { ...report.report, left: [...report.report.left, ...locked] } }
      })
    }))
    const { activePath } = useEditor.getState()
    if (activePath) focusDoc(activePath)
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not make the change: ${reason}`)
    useSearch.setState({ changes: { ...changes, isWriting: false } })
  }
}

export const withEdits = (text: string, edits: ReadonlyArray<TextEdit>) => {
  let after = ''
  let copied = 0
  for (const { from, to, insert } of edits) {
    after += text.slice(copied, from) + insert
    copied = to
  }
  return after + text.slice(copied)
}

export const previewChange = async ({ prepared, ticks }: ChangesPlan, path: string): Promise<ReplacePreview> => {
  const file = prepared.files.find((candidate) => candidate.path === path)
  const own = prepared.edits.find((candidate) => candidate.path === path)
  if (!own) return { type: 'refused', reason: file?.locked ?? { type: 'missing' } }
  const unsaved = unsavedTexts().find((text) => text.path === path)?.text
  let before = unsaved
  if (before === undefined) {
    const read = await ipc.readFile(path)
    if (read.type !== 'text' || read.version !== own.version) return { type: 'refused', reason: { type: 'changed' } }
    before = read.text
  }
  // Nothing ticked still shows what would change, so the diff can be looked at before deciding.
  const [picked] = tickedEdits({ ...prepared, edits: [own] }, ticks)
  return { type: 'done', before, after: withEdits(before, (picked ?? own).edits) }
}
