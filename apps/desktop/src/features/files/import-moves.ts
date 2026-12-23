import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { create } from 'zustand'
import { unsavedTexts } from '@/features/editor/buffers'
import { isRemotePath } from '@/features/environments/mirror'
import { MOVE_ASK_MS } from '@/features/language-server/constants'
import { importEdits } from '@/features/language-server/move-files'
import type { FileMove } from '@/features/language-server/move-files'
import { serverErrorText } from '@/features/language-server/utils'
import { writeChanges } from '@/features/search/changes'
import { tickedIn } from '@/features/search/results'
import { undoReplacements } from '@/features/search/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { projectRootOf } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { EditLabel, PreparedEdits, SearchFile } from '@/lib/ipc'
import { baseName, isInside, relativeTo } from './paths'

export type ImportAnswer = 'update' | 'leave' | 'cancel'

type ImportQuestion = { moved: string; files: Array<string>; answer: (answer: ImportAnswer) => void }

// The question stays while its dialog fades out.
export const useImportQuestion = create<{ question: ImportQuestion | null; isOpen: boolean }>(() => ({
  question: null,
  isOpen: false
}))

const ask = (moved: string, files: Array<string>) =>
  new Promise<ImportAnswer>((resolve) => {
    const answer = (value: ImportAnswer) => {
      useImportQuestion.setState({ isOpen: false })
      resolve(value)
    }
    useImportQuestion.setState({ question: { moved, files, answer }, isOpen: true })
  })

// Long enough that a quick answer shows nothing.
const BUSY_DELAY_MS = 500

const editsFor = async (root: string, moves: ReadonlyArray<FileMove>, moved: string) => {
  const over = new AbortController()
  let busy: string | number | undefined
  const shown = setTimeout(() => {
    const action = { label: t`Skip`, onClick: () => over.abort() }
    busy = toast.loading(t`Looking for imports of ${moved}`, { action })
  }, BUSY_DELAY_MS)
  const late = setTimeout(() => {
    over.abort()
    toast.info(t`The imports of ${moved} were not looked at: the language server did not answer in time.`)
  }, MOVE_ASK_MS)
  try {
    return await importEdits(root, moves, over.signal)
  } catch (error) {
    const reason = serverErrorText(error)
    toast.error(t`The imports of ${moved} were not looked at: ${reason}`)
    return null
  } finally {
    clearTimeout(shown)
    clearTimeout(late)
    if (busy !== undefined) toast.dismiss(busy)
  }
}

// A generated file and the like stays as it is, as in every change nobody ticked it for.
const isUpdated = (file: SearchFile) => tickedIn(file, {}) > 0

type Planned = { prepared: PreparedEdits | null; skipped: ReadonlyArray<string> }

const prepare = async (root: string, moves: ReadonlyArray<FileMove>, moved: string): Promise<Planned> => {
  const answer = await editsFor(root, moves, moved)
  if (!answer) return { prepared: null, skipped: [] }
  // No await until the texts are read below: the places fit only the text as it is now.
  const skipped = answer.stale
  const steps = answer.edit.steps.filter((step) => step.type !== 'edit' || !skipped.includes(step.path))
  if (steps.length === 0) return { prepared: null, skipped }
  const renames = moves.map(({ from, to }) => ({ type: 'rename', from, to, ignoreIfExists: false }) as const)
  const texts = unsavedTexts().filter(({ path }) => isInside(root, path))
  const prepared = await ipc.editsPrepare(
    root,
    [...steps, ...renames],
    null,
    texts.map(({ path, text }) => ({ path, text }))
  )
  // Only the move itself counts here, and the plain one says best why it cannot be made.
  const left = prepared.files.filter((file) => !isUpdated(file))
  const canUpdate = prepared.refused.length === 0 && left.length < prepared.files.length
  // `writeChanges` names the locked ones itself.
  const unnamed = canUpdate ? left.filter((file) => !file.locked) : left
  return { prepared: canUpdate ? prepared : null, skipped: [...skipped, ...unnamed.map((file) => file.path)] }
}

const labelOf = (root: string, moves: ReadonlyArray<FileMove>): EditLabel => {
  const [first] = moves
  if (!first || moves.length > 1) {
    const count = plural(moves.length, { one: '# item', other: '# items' })
    return { kind: 'fix', from: t`Move ${count}`, to: '' }
  }
  const { from, to } = first
  const isRenamed = baseName(from) !== baseName(to)
  return {
    kind: 'rename',
    from: isRenamed ? baseName(from) : relativeTo(root, from),
    to: isRenamed ? baseName(to) : relativeTo(root, to)
  }
}

const MAX_NAMED = 3

const namesOf = (paths: ReadonlyArray<string>) => {
  const names = paths.slice(0, MAX_NAMED).map(baseName).join(', ')
  const more = paths.length - MAX_NAMED
  return more > 0 ? plural(more, { one: `${names} and # more`, other: `${names} and # more` }) : names
}

const tellLeft = (paths: ReadonlyArray<string>, hasReport: boolean) => {
  if (paths.length === 0) return
  const names = namesOf([...new Set(paths)])
  const action = { label: t`Show`, onClick: () => useLayout.getState().showRightSidebar('search') }
  toast.warning(t`The imports in ${names} were left alone.`, hasReport ? { action } : undefined)
}

const tellDone = (root: string, files: number, undoIds: ReadonlyArray<string>) => {
  if (files === 0) return
  const count = plural(files, { one: '# file', other: '# files' })
  const action = { label: t`Undo`, onClick: () => void undoReplacements(root, undoIds) }
  toast.success(t`Imports updated in ${count}`, { action })
}

let isMoving = false

// 'moved' when the items are at their new place with their imports, 'plain' when they still have to be moved.
export const moveWithImports = async (moves: ReadonlyArray<FileMove>): Promise<'moved' | 'plain' | 'cancelled'> => {
  const [first] = moves
  const { updateImportsOnMove } = useSettings.getState()
  if (!first || updateImportsOnMove === 'never' || isRemotePath(first.from)) return 'plain'
  const root = projectRootOf(first.from)
  if (!root || !moves.every(({ from, to }) => isInside(root, from) && isInside(root, to))) return 'plain'
  if (isMoving) {
    toast.info(t`Another file is still being moved. Try again in a moment.`)
    return 'cancelled'
  }
  isMoving = true
  try {
    const others = moves.length - 1
    const name = baseName(first.from)
    const moved = others > 0 ? plural(others, { one: `${name} and # more`, other: `${name} and # more` }) : name
    const { prepared, skipped } = await prepare(root, moves, moved)
    if (!prepared) {
      tellLeft(skipped, false)
      return 'plain'
    }
    if (updateImportsOnMove === 'ask') {
      const answer = await ask(
        moved,
        prepared.files.filter(isUpdated).map(({ path }) => relativeTo(root, path))
      )
      if (answer !== 'update') return answer === 'leave' ? 'plain' : 'cancelled'
    }
    const done = await writeChanges(root, labelOf(root, moves), prepared, {})
    if (done.moved.length < moves.length) {
      // Nothing was changed, and the plain move says best why it cannot be made.
      if (done.undoIds.length === 0) return 'plain'
      // Moved outside this change, its Undo would bring back the imports without the move.
      await undoReplacements(root, done.undoIds)
      throw new Error(t`The move did not work, so its imports were changed back.`)
    }
    tellDone(root, done.files, done.undoIds)
    tellLeft([...skipped, ...done.left.map((file) => file.path)], done.left.length > 0)
    return 'moved'
  } finally {
    isMoving = false
  }
}
