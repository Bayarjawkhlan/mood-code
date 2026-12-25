import type {
  RemovedWorktreeView,
  ThreadSummary,
  WorktreeLook,
  WorktreeMergeLook,
  WorktreeThreadView,
  WorktreeView
} from '@mood-code/protocol'
import { canMergeIntoParent } from '@/features/orchestration/utils'
import type { Thread, ThreadWorktree } from '@/features/workspace/types'
import { isUnreadable, unpushedOf } from '@/features/worktrees/listing'
import type { ListedWorktree } from '@/features/worktrees/listing'
import {
  afterwardsNote,
  mergeQuestion,
  mergeRemovalBlock,
  removalBlock,
  removalQuestion,
  worktreeStateParts
} from '@/features/worktrees/questions'
import { isDone, isMade, shownWorktree, threadsOn } from '@/features/worktrees/targets'
import { ignoredLabel } from '@/features/worktrees/utils'
import type { WorktreeState } from '@/lib/ipc'

export const toThreadWorktree = (thread: Thread, threads: ReadonlyArray<Thread>): Pick<ThreadSummary, 'worktree'> => {
  const own = shownWorktree(thread)
  if (!own) {
    const { removedWorktree: gone } = thread
    return gone ? { worktree: { branch: gone.branch, base: gone.base, state: 'removed' } } : {}
  }
  const unmerged = thread.parent?.unmerged ?? 0
  return {
    worktree: {
      branch: own.branch,
      base: own.base,
      state: own.path === null ? 'planned' : 'here',
      ...(canMergeIntoParent(thread, threads) && { intoParent: true }),
      ...(unmerged > 0 && { unmergedFiles: unmerged })
    }
  }
}

const toThreadView = (thread: Thread): WorktreeThreadView => ({
  threadId: thread.id,
  title: thread.title,
  settled: isDone(thread),
  running: thread.turnStartedAt !== null
})

type ListFacts = { id: string; threads: ReadonlyArray<Thread>; isKept: boolean }

export const toWorktreeView = (
  { project, entry }: ListedWorktree,
  { id, threads, isKept }: ListFacts
): WorktreeView => {
  const sharers = threadsOn(threads, entry.path)
  const owner = sharers.find((thread) => isMade(thread.worktree))
  const cannotRead = isUnreadable(entry)
  return {
    id,
    projectId: project.id,
    branch: entry.branch,
    base: owner?.worktree?.base ?? null,
    folder: entry.path,
    missing: entry.missing,
    ...(cannotRead && { unreadable: true }),
    merged: entry.merged,
    uncommitted: entry.uncommitted,
    unpushed: unpushedOf(entry) ?? 0,
    ignored: entry.ignored,
    size: entry.size,
    threads: sharers.map(toThreadView),
    kept: isKept,
    state: worktreeStateParts(entry),
    blocked: removalBlock(sharers),
    mergeThreadId: owner?.id ?? null
  }
}

export const toRemovedViews = (threads: ReadonlyArray<Thread>, projectIds: ReadonlySet<string>) => {
  const views = new Map<string, RemovedWorktreeView>()
  for (const thread of threads) {
    const { projectId, removedWorktree: gone } = thread
    if (!gone || projectId === null || !projectIds.has(projectId)) continue
    const key = `${projectId} ${gone.branch}`
    const known = views.get(key) ?? { projectId, branch: gone.branch, base: gone.base, threads: [] }
    views.set(key, { ...known, threads: [...known.threads, toThreadView(thread)] })
  }
  return [...views.values()]
}

export type RemovalFacts = {
  path: string | null
  branch: string | null
  base: string | null
  state: WorktreeState | null
  // Another one for every other state of its commits and files, those Git ignores left out.
  fingerprint: string | null
  // Commits that are on no remote, which a worktree without a thread has no base to compare with. Null when Git could not
  // count them.
  unpushed: number | null
  threads: ReadonlyArray<Thread>
}

export const removalLook = (facts: RemovalFacts): Omit<WorktreeLook, 'id'> => {
  const { branch, base, state, unpushed, threads } = facts
  const here = state?.exists ? state : null
  const uncommitted = here?.uncommitted ?? 0
  const unmerged = here === null ? 0 : base === null ? unpushed : here.unmerged
  const loose = here?.loose.count ?? 0
  const { title, lines, confirm } = removalQuestion({ state, branch, unmerged, threads })
  const ignored = here?.ignored ?? null
  return {
    title,
    lines: lines.map(({ text }) => text),
    losesWork:
      uncommitted > 0 ||
      loose > 0 ||
      unmerged === null ||
      unmerged > 0 ||
      (ignored !== null && (ignored.count > 0 || !ignored.complete)),
    uncommitted,
    unmerged: unmerged ?? 0,
    ignored,
    confirm,
    ...(unmerged === null && { unmergedUnknown: true }),
    ...(here !== null && loose > 0 && { loose: here.loose })
  }
}

type MergeFacts = {
  worktree: Pick<ThreadWorktree, 'branch' | 'base'>
  title: string
  state: WorktreeState | null
  threads: number
}

export const mergeLook = ({ worktree, title, state, threads }: MergeFacts): Omit<WorktreeMergeLook, 'id'> => {
  const { branch, base } = worktree
  const block = mergeRemovalBlock(state, branch)
  return {
    ...mergeQuestion({ branch, base }),
    branch,
    base,
    commits: state?.unmerged ?? null,
    squashTitle: title,
    afterwards: afterwardsNote(threads),
    ignoredText: state ? ignoredLabel(state.ignored) : null,
    ...(block !== null && { removeBlocked: block })
  }
}
