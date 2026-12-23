import type { EditorView } from '@codemirror/view'
import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { docOfId } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { viewOf } from '@/features/editor/view'
import { sayAt } from '@/features/language-server/extensions'
import { registerCommands } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { reasonText, revert, stage } from './actions'
import { baseOf } from './base'
import { commitAtCursor } from './blame-line'
import { currentChanges, gitView } from './change-marks'
import { openChange } from './change-panel'
import { changesOf, nextHunk, pickedAt, rangesOf } from './changes'
import type { Changes } from './changes'
import { openCard } from './commit-tooltip'
import { solveAtCursor } from './conflict-marks'
import { openHistory } from './history'
import { stepConflict } from './solving'
import { useGitEditor } from './store'

type Seen = { view: EditorView; path: string; docId: string; side: 'shown' | 'old' }

const sayNoBase = (path: string) => {
  const base = baseOf(path)
  if (base?.type === 'none') toast.info(reasonText(base.reason))
}

const seenBy = (view: EditorView | null): Seen | null => {
  const shown = view?.state.facet(gitView)
  return view && shown ? { view, ...shown } : null
}

// The old side of a split diff shows no document of its own, so its changes come from the other side's.
const changesFor = ({ view, path, docId, side }: Seen): Changes | null => {
  if (side === 'shown') return currentChanges(view.state, path)
  const base = baseOf(path)
  const doc = docOfId(docId)
  return base?.type === 'known' && doc ? changesOf(base, doc) : null
}

export const goToChange = (view: EditorView | null, step: 1 | -1) => {
  const seen = seenBy(view)
  if (!seen) return
  const changes = changesFor(seen)
  if (!changes || (seen.docId === seen.path && changes.base.head === null)) {
    if (changes) toast.info(t`This file is not in the last commit yet, so all of it is new.`)
    else sayNoBase(seen.path)
    return
  }
  const { state } = seen.view
  const line = state.doc.lineAt(state.selection.main.head).number - 1
  const index = nextHunk(changes.hunks, line, step)
  if (index === null) {
    sayAt(seen.view, state.selection.main.head, t`Nothing changed since the last commit`)
    return
  }
  if (seen.docId === seen.path) {
    openChange(seen.view, seen.path, index)
    return
  }
  const hunk = changes.hunks[index]
  if (!hunk) return
  const [first, count] = [seen.side === 'old' ? hunk.fromA : hunk.fromB, state.doc.lines]
  seen.view.dispatch({ selection: { anchor: state.doc.line(Math.min(first + 1, count)).from }, scrollIntoView: true })
  seen.view.focus()
}

const withPicked = (view: EditorView | null, action: (seen: Seen, changes: Changes, at: PickedNow) => void) => {
  const seen = seenBy(view)
  if (!seen) return
  const changes = changesFor(seen)
  if (!changes) {
    sayNoBase(seen.path)
    return
  }
  const { doc, selection } = seen.view.state
  const at = pickedAt(changes, doc, selection, seen.side)
  if (at) action(seen, changes, at)
  else sayAt(seen.view, selection.main.head, t`Nothing changed here since the last commit`)
}

type PickedNow = NonNullable<ReturnType<typeof pickedAt>>

const isPickStaged = (changes: Changes, { picked }: PickedNow) => {
  const touched = changes.hunks.filter(
    ({ fromA, toA, fromB, toB }) =>
      [...picked.old].some((line) => fromA <= line && line < toA) ||
      [...picked.shown].some((line) => fromB <= line && line < toB)
  )
  return touched.every((hunk) => changes.staged[changes.hunks.indexOf(hunk)] === true)
}

export const stageAt = (view: EditorView | null) =>
  withPicked(view, (seen, changes, at) => void stage(seen, changes, at.picked, !isPickStaged(changes, at)))

export const revertAt = (view: EditorView | null) =>
  withPicked(view, (seen, changes, at) => void revert(seen, changes, at.picked))

export const showLineCommit = async (view: EditorView | null) => {
  const seen = seenBy(view)
  if (!seen || seen.docId !== seen.path) return
  const pos = seen.view.state.selection.main.head
  if (baseOf(seen.path)?.type === 'none') {
    sayNoBase(seen.path)
    return
  }
  try {
    const shown = await commitAtCursor(seen.view, seen.path, 'card')
    if (shown) openCard(seen.view, pos, { ...shown, hasFocus: true })
    else sayAt(seen.view, pos, t`This line is not committed yet`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    toast.error(t`Could not read who changed this file: ${reason}`)
  }
}

const toggleBlame = (path: string) => {
  const base = baseOf(path)
  if (base?.type !== 'known') {
    sayNoBase(path)
    return
  }
  if (base.head === null) {
    toast.info(t`This file is not committed yet, so it has no history.`)
    return
  }
  const { blamed, setBlamed } = useGitEditor.getState()
  setBlamed(path, !blamed.has(path))
}

// Of the selected lines when there are some.
export const historyAt = (view: EditorView | null) => {
  const seen = seenBy(view)
  if (!seen) return
  const { doc, selection } = seen.view.state
  const [first, ...rest] = seen.side === 'shown' ? rangesOf(doc, selection) : []
  const lines = first ? { from: first.from, to: Math.max(first.to, ...rest.map(({ to }) => to)) } : null
  void openHistory(seen.path, lines, seen.docId)
}

const command = (id: string, title: Command['title'], combo: string | null, run: (view: EditorView | null) => void) =>
  ({
    id,
    title,
    category: 'Editor',
    defaultKeys: combo === null ? null : keys(combo),
    when: 'editor',
    run: ({ target }) => run(viewOf(target))
  }) satisfies Command

const withPath = (action: (path: string) => void) => () => {
  const { activePath } = useEditor.getState()
  if (activePath !== null) action(activePath)
}

const conflictStep = (step: 1 | -1) => (view: EditorView | null) => {
  const { activePath } = useEditor.getState()
  if (view && activePath !== null) stepConflict(view, activePath, step)
}

registerCommands([
  command('editor.nextChange', msg`Go to the next change`, 'Alt+F5', (view) => goToChange(view, 1)),
  command('editor.previousChange', msg`Go to the previous change`, 'Alt+Shift+F5', (view) => goToChange(view, -1)),
  command('editor.stageChange', msg`Stage or unstage the change or the selected lines`, 'Meta+KeyR KeyS', stageAt),
  command('editor.revertChange', msg`Revert the change or the selected lines`, 'Meta+KeyR KeyD', revertAt),
  command(
    'editor.showLineCommit',
    msg`Show the commit of this line`,
    'Meta+KeyR KeyC',
    (view) => void showLineCommit(view)
  ),
  command('editor.toggleBlame', msg`Show or hide blame for the file`, 'Meta+KeyR KeyB', withPath(toggleBlame)),
  command('editor.fileHistory', msg`Show the history of the file or the selected lines`, 'Meta+KeyR KeyH', historyAt),
  command(
    'editor.compareWith',
    msg`Compare the file with a branch, a commit or another file`,
    'Meta+KeyR KeyV',
    withPath((path) => useGitEditor.getState().setComparing(path))
  ),
  command('editor.nextConflict', msg`Go to the next conflict`, 'Meta+KeyR KeyN', conflictStep(1)),
  command('editor.previousConflict', msg`Go to the previous conflict`, null, conflictStep(-1)),
  command(
    'editor.keepOurs',
    msg`Conflict: keep ours`,
    'Meta+KeyR Digit1',
    (view) => view && solveAtCursor(view, 'ours')
  ),
  command(
    'editor.keepTheirs',
    msg`Conflict: keep theirs`,
    'Meta+KeyR Digit2',
    (view) => view && solveAtCursor(view, 'theirs')
  ),
  command(
    'editor.keepBoth',
    msg`Conflict: keep both`,
    'Meta+KeyR Digit3',
    (view) => view && solveAtCursor(view, 'both')
  )
])
