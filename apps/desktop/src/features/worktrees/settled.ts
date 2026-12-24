import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import { isInUse } from './in-use'
import { useWorktreeDialog } from './store'
import { isSettledTarget, settledTargets, threadsOn, unusedTargets } from './targets'
import { cleanUpWorktree, inUseReason, isProtected, keptReason, localProjectOf } from './utils'

type Settled = ReadonlyMap<string, Thread>
type Kept = Parameters<typeof keptReason>[0]

const toastId = (target: string) => `worktree-settled:${target}`

const settledNow = () => settledTargets(useWorkspace.getState().threads)

// One at a time, so each is checked right before its own removal: a thread may wake up while the others are removed.
export const removeSettledWorktrees = async (targets: ReadonlyArray<string>) => {
  const removed: Array<string> = []
  const kept = new Map<string, Kept>()
  const failures: Array<string> = []
  const isReady = (target: string) => isSettledTarget(useWorkspace.getState().threads, target) && !isProtected(target)
  for (const target of targets) {
    const [owner] = threadsOn(useWorkspace.getState().threads, target)
    const project = owner ? localProjectOf(owner) : null
    if (!project) continue
    try {
      const result = await cleanUpWorktree(project.path, target, 'pushed', () => isReady(target))
      if (result?.kind === 'removed') removed.push(target)
      else if (result) kept.set(target, result)
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  const [failure] = failures
  if (failure !== undefined) {
    toast.error(
      plural(failures.length, { one: 'Could not remove the worktree', other: 'Could not remove # worktrees' }),
      { description: failure }
    )
  }
  return { removed, kept, failed: failures.length > 0 }
}

export const toastRemoved = (count: number) =>
  toast.success(plural(count, { one: 'Removed # worktree', other: 'Removed # worktrees' }), {
    description: count === 1 ? t`The branch is kept.` : t`Their branches are kept.`
  })

const removeOne = async (target: string, owner: Thread) => {
  const branch = owner.worktree?.branch ?? ''
  const { removed, kept } = await removeSettledWorktrees([target])
  if (removed.includes(target)) {
    toast.success(t`Removed the worktree of ${branch}`, { description: t`The branch is kept.` })
    return
  }
  const result = kept.get(target)
  if (!result && !isInUse(target)) return
  toast(t`Kept the worktree of ${branch}`, {
    description: result ? keptReason(result) : inUseReason(),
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

let isSettlingQuietly = false

export const settleKeepingWorktree = (threadId: string) => {
  isSettlingQuietly = true
  try {
    settleThread(threadId, true)
    const { threads, placeThread } = useWorkspace.getState()
    const settledAt = threads.find((thread) => thread.id === threadId)?.settledAt
    if (settledAt) placeThread(threadId, { autoClosedAt: settledAt })
  } finally {
    isSettlingQuietly = false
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
    if (isSettlingQuietly) return
    const quiet = new Set(unusedTargets(state.threads))
    for (const target of fresh.keys()) if (quiet.has(target) || isProtected(target)) fresh.delete(target)
    if (fresh.size === 0) return
    const { worktreeWhenSettled, worktreeSettledDays } = useSettings.getState()
    switch (worktreeWhenSettled) {
      case 'keep':
        return
      case 'ask':
        askAbout(fresh)
        return
      case 'remove':
        // Any other number of days is up to the hourly cleanup.
        if (worktreeSettledDays === 0) void removeFresh(fresh)
    }
  })
}
