import type { EditorView } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { saveDoc } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { viewOf } from '@/features/editor/view'
import { baseName, isInside, joinPath, relativeTo } from '@/features/files/paths'
import { trashItems, unsavedUnder } from '@/features/files/utils'
import { useGit } from '@/features/git/store'
import { isConflict, runAction, stagePaths } from '@/features/git/utils'
import { showCode } from '@/features/previews/view-mode'
import { writeToAgent } from '@/features/problems/utils'
import type { ActiveLocation } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { GitConflictFile, GitConflicts } from '@/lib/ipc'
import { goToConflict } from './conflict-marks'
import { buildConflictPrompt } from './conflict-prompt'
import { isOpenOnDisk, leftIn } from './conflicts'
import type { Seen } from './conflicts'
import { useGitEditor } from './store'

let asked = 0

const load = async (root: string) => {
  const id = ++asked
  const found = await ipc.gitConflicts(root)
  if (id === asked) useGitEditor.setState({ conflicts: { root, ...found } })
  return found.files
}

// Only a repository with conflicts is looked through, whenever Git's status changes.
export const useConflicts = (root: string | null) => {
  const status = useGit((state) => (root !== null && state.root === root ? state.status : null))
  const known = useGitEditor((state) => state.conflicts)
  useEffect(() => {
    if (root === null || !status) return
    if (status.files.some(isConflict)) {
      load(root).catch((error: unknown) => console.error('Could not read the conflicts', error))
      return
    }
    asked++
    useGitEditor.setState({ conflicts: null })
  }, [root, status])
  return known !== null && known.root === root ? known : NONE
}

const NONE: GitConflicts = { sides: { ours: null, theirs: null }, files: [] }

type OnScreen = Record<string, Seen | undefined>

export const countLeft = (root: string, files: ReadonlyArray<GitConflictFile>, onScreen: OnScreen) => {
  const counts = files.map((file) =>
    file.kind === 'bothChanged' ? (leftIn(file, onScreen[joinPath(root, file.path)]) ?? 1) : 1
  )
  return {
    conflicts: counts.reduce((total, count) => total + count, 0),
    files: counts.filter((count) => count > 0).length
  }
}

const waitForView = async (path: string) => {
  for (let tries = 0; tries < 60; tries++) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const view = viewOf(null)
    if (useEditor.getState().activePath === path && view && view.state.doc.length > 0) return view
  }
  return null
}

export const openConflict = async (root: string, file: GitConflictFile, step: 1 | -1 = 1) => {
  const path = joinPath(root, file.path)
  if (!file.isOnDisk) return
  showCode(path)
  useEditor.getState().openFile(path)
  if (file.isBinary) return
  const view = await waitForView(path)
  if (view) goToConflict(view, step, step === 1 ? -1 : view.state.doc.lines)
}

// On to the next file once this one has none further on, and around at the end.
export const stepConflict = (view: EditorView, path: string, step: 1 | -1) => {
  if (goToConflict(view, step)) return
  const { conflicts, onScreen } = useGitEditor.getState()
  const files =
    conflicts?.files.filter((file) => (leftIn(file, onScreen[joinPath(conflicts.root, file.path)]) ?? 0) > 0) ?? []
  const here = files.findIndex((file) => conflicts && joinPath(conflicts.root, file.path) === path)
  const next = files.at((here + step + files.length) % Math.max(files.length, 1))
  if (!conflicts || !next || files.length === 1) {
    if (!goToConflict(view, step, step === 1 ? -1 : view.state.doc.lines)) toast.info(t`There are no conflicts left.`)
    return
  }
  void openConflict(conflicts.root, next, step)
}

// Staging tells Git a conflict is solved, so it happens only when no marker is left on disk.
export const markSolved = async (root: string, path: string) => {
  const name = baseName(path)
  if (useEditor.getState().dirty[path]) await saveDoc(path)
  if (useEditor.getState().dirty[path]) return
  const relative = isInside(root, path) ? relativeTo(root, path) : path
  try {
    const file = (await load(root)).find((item) => item.path === relative)
    if (!file) return
    if (isOpenOnDisk(file)) {
      toast.info(t`${name} still has conflict lines, such as <<<<<<< or >>>>>>>.`)
      return
    }
  } catch (error) {
    toast.error(t`Could not stage`, { description: error instanceof Error ? error.message : String(error) })
    return
  }
  await stagePaths(root, [relative])
}

export const markAllSolved = (root: string) =>
  runAction(root, 'files', async () => {
    const isUnsaved = (path: string) => useEditor.getState().dirty[joinPath(root, path)] === true
    for (const { path } of await load(root)) if (isUnsaved(path)) await saveDoc(joinPath(root, path))
    const solved = (await load(root)).filter((file) => file.isOnDisk && !isOpenOnDisk(file) && !isUnsaved(file.path))
    if (solved.length > 0) {
      await ipc.gitStage(
        root,
        solved.map((file) => file.path)
      )
    }
  })

export const deleteConflicted = async (root: string, { path, isOnDisk }: GitConflictFile) => {
  const file = joinPath(root, path)
  const name = baseName(path)
  if (unsavedUnder([file]).length > 0) toast.info(t`${name} has unsaved text. Save it first.`)
  else if (!isOnDisk || (await trashItems([file]))) await stagePaths(root, [path])
}

export const solveWithAgent = async (location: ActiveLocation) => {
  try {
    const files = await load(location.root)
    if (files.length === 0) toast.info(t`There are no conflicts left.`)
    // A new worktree would start from a commit and have no conflicts to solve.
    else writeToAgent(location, buildConflictPrompt(files), { kind: 'checkout' })
  } catch (error) {
    toast.error(t`Git could not read this folder`, {
      description: error instanceof Error ? error.message : String(error)
    })
  }
}
