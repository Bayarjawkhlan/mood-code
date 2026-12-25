import { plural, t } from '@lingui/core/macro'
import type { Thread, ThreadWorktree } from '@/features/workspace/types'
import type { WorktreeEntry, WorktreeState } from '@/lib/ipc'
import { isUnreadable } from './listing'
import { isDone } from './targets'
import { ignoredLabel, looseLabel, uncommittedLabel, unmergedLabel } from './utils'

export const afterwardsNote = (threads: number) =>
  threads > 1
    ? t`Its ${threads} threads stay and work in the project folder from now on. Their turn snapshots are deleted, so their files can no longer be rolled back.`
    : t`The thread stays and works in the project folder from now on. Its turn snapshots are deleted, so its files can no longer be rolled back.`

export const mergeQuestion = ({ branch, base }: Pick<ThreadWorktree, 'branch' | 'base'>) => ({
  title: t`Merge into ${base}?`,
  text: t`Brings the commits of ${branch} into ${base}. If the two conflict nothing is merged and the worktree stays as it is.`
})

type RemovalLine = { text: string; isWarning?: true }

type RemovalQuestion = {
  title: string
  lines: ReadonlyArray<RemovalLine>
  // Asked once more before work is lost, or when the worktree is not on its branch.
  confirm: string | null
}

type RemovalFacts = {
  state: WorktreeState | null
  // Why Git could not read it, so nobody knows what would be lost.
  problem?: string | null
  branch: string | null
  // Null when Git could not tell.
  unmerged: number | null
  threads: ReadonlyArray<Thread>
}

const headLines = (state: WorktreeState, branch: string | null): Array<RemovalLine> => {
  const { head, loose } = state
  const { count } = loose
  if (count > 0) {
    const names = [...loose.named.map(({ summary }) => summary), ...(count > loose.named.length ? ['…'] : [])].join(
      ', '
    )
    const text = plural(count, {
      one: `# commit is on no branch and is lost: ${names}`,
      other: `# commits are on no branch and are lost: ${names}`
    })
    return [{ text, isWarning: true }]
  }
  if (head === null) return [{ text: t`It is on no branch, and all its commits are kept elsewhere.` }]
  return branch !== null && head !== branch
    ? [{ text: t`${head} is checked out in it instead of ${branch}. Both branches keep what is not merged.` }]
    : []
}

const branchLines = (branch: string | null, unmerged: number | null): Array<RemovalLine> => {
  if (branch === null) return []
  if (unmerged === null) {
    return [
      {
        text: t`Git could not tell whether the work on ${branch} is in its base branch. If it is not, the branch is kept.`,
        isWarning: true
      }
    ]
  }
  const commits = unmergedLabel(unmerged)
  return [
    {
      text:
        unmerged > 0
          ? t`The branch ${branch} is kept with its ${commits}.`
          : t`The branch ${branch} is deleted too, once its work is in the base branch.`
    }
  ]
}

const removalLines = ({ state, problem, branch, unmerged, threads }: RemovalFacts): Array<RemovalLine> => {
  if (threads.some((thread) => thread.turnStartedAt !== null)) {
    return [{ text: t`The agent is still working in it. Stop the thread first.` }]
  }
  if (problem) {
    return [{ text: t`Git could not read it, so it cannot be deleted here: ${problem}`, isWarning: true }]
  }
  if (state === null || !state.exists) {
    return [{ text: t`Its folder is already gone; Mood Code forgets it and prunes git’s record of it.` }]
  }
  const changes = uncommittedLabel(state.uncommitted)
  const ignored = ignoredLabel(state.ignored)
  return [
    {
      text:
        state.uncommitted > 0
          ? t`Its folder is deleted with ${changes}, which are lost.`
          : t`Its folder is deleted. It has no uncommitted changes.`
    },
    ...(ignored === null
      ? []
      : [{ text: t`${ignored}. Files git ignores are on no branch.`, isWarning: true as const }]),
    ...headLines(state, branch),
    ...branchLines(branch, unmerged),
    ...(threads.length > 0 ? [{ text: afterwardsNote(threads.length) }] : [])
  ]
}

const removalConfirm = ({ state, problem, branch }: RemovalFacts) => {
  if (problem || state === null || !state.exists) return null
  const { uncommitted, loose, head } = state
  const [changes, commits] = [uncommittedLabel(uncommitted), looseLabel(loose.count)]
  if (uncommitted > 0 && loose.count > 0) {
    return t`Delete the worktree and lose ${changes} and ${commits}? This cannot be undone.`
  }
  if (uncommitted > 0) return t`Delete the worktree and lose ${changes}? This cannot be undone.`
  if (loose.count > 0) return t`Delete the worktree and lose ${commits}? This cannot be undone.`
  return branch !== null && head !== branch ? t`The worktree is not on its branch ${branch}. Delete it anyway?` : null
}

export const removalQuestion = (facts: RemovalFacts): RemovalQuestion => ({
  title: t`Delete this worktree?`,
  lines: removalLines(facts),
  confirm: removalConfirm(facts)
})

// Why a merge cannot take the worktree with it; null when it can.
export const mergeRemovalBlock = (state: WorktreeState | null, branch: string) => {
  if (state === null || !state.exists || state.head === branch) return null
  const { head } = state
  return head === null
    ? t`The worktree is on no branch, so it cannot be deleted with the merge. Delete it on its own, which says what is lost.`
    : t`${head} is checked out in the worktree instead of ${branch}, so it cannot be deleted with the merge.`
}

// Why the list does not offer to remove it now; null when it does.
export const removalBlock = (threads: ReadonlyArray<Thread>) => {
  const running = threads.find((thread) => thread.turnStartedAt !== null)?.title
  if (running !== undefined) return t`“${running}” is running here.`
  return threads.every(isDone) ? null : t`Settle all its threads to remove it.`
}

const unpushedLabel = (count: number) => plural(count, { one: '# commit not pushed', other: '# commits not pushed' })

export const worktreeStateParts = (entry: WorktreeEntry) => {
  if (entry.missing) return [t`Folder missing`]
  if (isUnreadable(entry)) return [t`Could not be read`]
  const ignored = ignoredLabel(entry.ignored)
  return [
    ...(entry.uncommitted > 0 ? [uncommittedLabel(entry.uncommitted)] : []),
    ...(entry.unpushed > 0 ? [unpushedLabel(entry.unpushed)] : []),
    ...(ignored === null ? [] : [ignored])
  ]
}
