import { plural, t } from '@lingui/core/macro'
import type { Thread, ThreadWorktree } from '@/features/workspace/types'
import type { WorktreeEntry, WorktreeState } from '@/lib/ipc'
import { isUnreadable } from './listing'
import { isDone } from './targets'
import { ignoredLabel, uncommittedLabel, unmergedLabel } from './utils'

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
  // Asked once more before changes are lost.
  confirm: string | null
}

type RemovalFacts = { state: WorktreeState | null; branch: string | null; threads: ReadonlyArray<Thread> }

const removalLines = ({ state, branch, threads }: RemovalFacts): Array<RemovalLine> => {
  if (threads.some((thread) => thread.turnStartedAt !== null)) {
    return [{ text: t`The agent is still working in it. Stop the thread first.` }]
  }
  if (state === null || !state.exists) {
    return [{ text: t`Its folder is already gone; Mood Code forgets it and prunes git’s record of it.` }]
  }
  const changes = uncommittedLabel(state.uncommitted)
  const commits = unmergedLabel(state.unmerged ?? 0)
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
    ...(branch === null
      ? []
      : [
          {
            text:
              (state.unmerged ?? 0) > 0
                ? t`The branch ${branch} is kept with its ${commits}.`
                : t`The branch ${branch} is deleted too, once its work is in the base branch.`
          }
        ]),
    ...(threads.length > 0 ? [{ text: afterwardsNote(threads.length) }] : [])
  ]
}

export const removalQuestion = (facts: RemovalFacts): RemovalQuestion => {
  const uncommitted = facts.state?.uncommitted ?? 0
  const changes = uncommittedLabel(uncommitted)
  return {
    title: t`Delete this worktree?`,
    lines: removalLines(facts),
    confirm: uncommitted > 0 ? t`Delete the worktree and lose ${changes}? This cannot be undone.` : null
  }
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
