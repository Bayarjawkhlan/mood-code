import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import { useWorktreeDialog } from './store'
import { isSettledTarget, settledTargets, threadsOn } from './targets'
import { forgetWorktrees, localProjectOf } from './utils'

type Settled = ReadonlyMap<string, Thread>

const toastId = (target: string) => `worktree-settled:${target}`

const settledNow = () => settledTargets(useWorkspace.getState().threads)

// Rust keeps a worktree with uncommitted or unpushed work; a thread may have woken up since the caller looked.
export const removeSettledWorktrees = async (targets: ReadonlyArray<string>) => {
  const byProject = new Map<string, Array<string>>()
  const { threads } = useWorkspace.getState()
  for (const target of targets) {
    const [owner] = threadsOn(threads, target)
    const project = owner ? localProjectOf(owner) : null
    if (project) byProject.set(project.path, [...(byProject.get(project.path) ?? []), target])
  }
  const removed: Array<string> = []
  for (const [root, group] of byProject) {
    try {
      const ready = group.filter((target) => isSettledTarget(useWorkspace.getState().threads, target))
      if (ready.length > 0) removed.push(...(await ipc.worktreeCleanup(root, ready, 'pushed')))
    } catch (error) {
      toast.error(t`Could not remove the worktree`, {
        description: error instanceof Error ? error.message : String(error)
      })
      return { removed, failed: true }
    }
  }
  if (removed.length > 0) forgetWorktrees(new Set(removed))
  return { removed, failed: false }
}

export const toastRemoved = (count: number) =>
  toast.success(plural(count, { one: 'Removed # worktree', other: 'Removed # worktrees' }), {
    description: count === 1 ? t`The branch is kept.` : t`Their branches are kept.`
  })

const removeOne = async (target: string, owner: Thread) => {
  const branch = owner.worktree?.branch ?? ''
  const { removed, failed } = await removeSettledWorktrees([target])
  if (failed) return
  if (removed.includes(target)) {
    toast.success(t`Removed the worktree of ${branch}`, { description: t`The branch is kept.` })
    return
  }
  if (!isSettledTarget(useWorkspace.getState().threads, target)) return
  toast(t`Kept the worktree of ${branch}`, {
    description: t`It has uncommitted changes or commits that are not pushed.`,
    action: {
      label: t`Remove…`,
      onClick: () => useWorktreeDialog.getState().open({ kind: 'delete', threadId: owner.id })
    }
  })
}

const removeFresh = async (fresh: Settled) => {
  const [only] = fresh
  if (fresh.size === 1 && only) return removeOne(...only)
  const { removed } = await removeSettledWorktrees([...fresh.keys()])
  if (removed.length > 0) toastRemoved(removed.length)
}

const askAbout = (fresh: Settled) => {
  if (fresh.size > 1) {
    const count = fresh.size
    toast(
      plural(count, {
        one: 'All threads in # worktree are settled',
        other: 'All threads in # worktrees are settled'
      }),
      {
        id: 'worktrees-settled',
        action: { label: t`Review…`, onClick: () => useSettingsPage.getState().open('worktrees') }
      }
    )
    return
  }
  for (const [target, owner] of fresh) {
    const branch = owner.worktree?.branch ?? ''
    toast(t`All threads in ${branch} are settled`, {
      id: toastId(target),
      action: { label: t`Remove worktree`, onClick: () => void removeOne(target, owner) }
    })
  }
}

// Only what becomes settled while the app runs counts, so a launch never asks about old worktrees again.
export const watchSettledWorktrees = () => {
  let known: Settled = settledNow()
  return useWorkspace.subscribe((state, previous) => {
    if (state.threads === previous.threads) return
    const settled = settledTargets(state.threads)
    const fresh = new Map([...settled].filter(([target]) => !known.has(target)))
    for (const target of known.keys()) if (!settled.has(target)) toast.dismiss(toastId(target))
    known = settled
    if (fresh.size === 0) return
    switch (useSettings.getState().worktreeWhenSettled) {
      case 'keep':
        return
      case 'ask':
        askAbout(fresh)
        return
      case 'remove':
        void removeFresh(fresh)
    }
  })
}
