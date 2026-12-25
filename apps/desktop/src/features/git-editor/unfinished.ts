import { t } from '@lingui/core/macro'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { unsavedUnder } from '@/features/files/utils'
import { useGit } from '@/features/git/store'
import { runAction } from '@/features/git/utils'
import { ipc } from '@/lib/ipc'
import type { GitMergeKind } from '@/lib/ipc'
import { useGitEditor } from './store'

let asked = 0

const load = async (root: string) => {
  const id = ++asked
  const found = await ipc.gitUnfinished(root)
  if (id === asked) useGitEditor.setState({ unfinished: found && { root, ...found } })
}

export const useUnfinished = (root: string) => {
  const status = useGit((state) => (state.root === root ? state.status : null))
  const known = useGitEditor((state) => state.unfinished)
  useEffect(() => {
    if (!status?.isRepo) return
    load(root).catch((error: unknown) => console.error('Could not look for an unfinished merge', error))
  }, [root, status])
  return known?.root === root ? known : null
}

// Git writes the files on disk, under the text that is not saved yet.
const isAllSaved = (root: string) => {
  const [name] = unsavedUnder([root])
  if (name === undefined) return true
  toast.info(t`${name} has unsaved text. Save it first.`)
  return false
}

const finishedText = (kind: GitMergeKind) => {
  switch (kind) {
    case 'merge':
      return t`The merge is finished`
    case 'rebase':
      return t`The rebase is finished`
    case 'cherryPick':
      return t`The cherry-pick is finished`
    case 'revert':
      return t`The revert is finished`
  }
}

const cancelledText = (kind: GitMergeKind) => {
  switch (kind) {
    case 'merge':
      return t`The merge is cancelled`
    case 'rebase':
      return t`The rebase is cancelled`
    case 'cherryPick':
      return t`The cherry-pick is cancelled`
    case 'revert':
      return t`The revert is cancelled`
  }
}

export const continueUnfinished = async (root: string, kind: GitMergeKind) => {
  if (!isAllSaved(root)) return
  await runAction(root, 'continue', async () => {
    const next = await ipc.gitUnfinishedContinue(root, kind)
    if (next === null) toast.success(finishedText(kind))
    else if (next.open > 0) toast.info(t`The next commit has conflicts too.`)
  })
}

export const cancelUnfinished = async (root: string, kind: GitMergeKind) => {
  if (!isAllSaved(root)) return
  await runAction(root, 'cancel', async () => {
    const hasGoneBack = await ipc.gitUnfinishedCancel(root, kind)
    if (hasGoneBack) toast.success(cancelledText(kind))
    else toast.warning(cancelledText(kind), { description: t`Commits made since it began are still on your branch.` })
  })
}
