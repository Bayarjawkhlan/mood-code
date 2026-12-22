import { plural, t } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { startCommit } from '@/features/git/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { commandInput, openCommandTab } from '@/features/terminal/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, Thread, ThreadWorktree } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { GitBranches, WorktreeEntry, WorktreeState } from '@/lib/ipc'
import { CLEANUP_INTERVAL_MS, DAY_MS } from './constants'
import { startsInWorktree } from './migrate'
import { worktreeSlug } from './names'
import { useWorktreeDialog } from './store'
import { idleTargets, threadsOn, worksIn, worktreeTarget } from './targets'
import type { WorkspaceChoice } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const projectOf = (thread: Thread) =>
  useWorkspace.getState().projects.find((project) => project.id === thread.projectId) ?? null

export const newThreadWorktree = (text: string, base: string): ThreadWorktree => ({
  base,
  branch: `${useSettings.getState().worktreeBranchPrefix.trim()}${worktreeSlug(text, newId())}`,
  path: null,
  root: null
})

// The branch the thread gets ends in a random tail, picked when it starts.
export const branchPreview = (prefix: string, text: string) =>
  `${prefix.trim()}${worktreeSlug(text, '').replace(/-$/, '')}`

// Turn snapshots are of the worktree's files, so they go with it instead of being restored onto the project folder.
const leaveWorktree = (threadId: string, projectPath: string) => {
  void ipc.snapshotsPrune(projectPath, threadId).catch(() => undefined)
  useWorkspace.getState().changeThread(threadId, ({ worktree: _gone, cwd: _folder, ...rest }) => ({
    ...rest,
    items: rest.items.map((item) =>
      item.kind === 'user' && item.fileSnapshot.kind !== 'notGitRepo'
        ? { ...item, fileSnapshot: { kind: 'none' } }
        : item
    )
  }))
}

const runSetup = (project: Project, path: string) => {
  const command = project.worktreeSetup?.trim()
  if (!command) return
  openCommandTab(t`Worktree setup`, path, path, commandInput(command))
  useLayout.getState().setTerminalOpen(true)
}

const creating = new Map<string, Promise<string>>()

export const createThreadWorktree = (thread: Thread, project: Project) => {
  const running = creating.get(thread.id)
  if (running) return running
  const worktree = thread.worktree
  if (!worktree) return Promise.resolve(project.path)
  const { worktreeLocation, worktreeFromRemote, keepMainUpToDate } = useSettings.getState()
  const promise = ipc
    .worktreeCreate(project.path, project.id, worktree.branch, worktree.base, {
      location: worktreeLocation,
      fromRemote: worktreeFromRemote,
      keepMainUpToDate
    })
    .then((made) => {
      useWorkspace.getState().updateThread(thread.id, {
        worktree: { ...worktree, branch: made.branch, path: made.path, root: made.root }
      })
      runSetup(project, made.path)
      return made.path
    })
    .catch((error: unknown) => {
      const reason = errorText(error)
      throw new Error(t`Could not create the worktree: ${reason}`, { cause: error })
    })
    .finally(() => creating.delete(thread.id))
  creating.set(thread.id, promise)
  return promise
}

export const uncommittedLabel = (count: number) =>
  plural(count, { one: '# uncommitted change', other: '# uncommitted changes' })

export const unmergedLabel = (count: number) => plural(count, { one: '# unmerged commit', other: '# unmerged commits' })

export const readWorktreeState = async (path: string | null, base: string | null): Promise<WorktreeState | null> =>
  path === null ? null : ipc.worktreeState(path, base).catch(() => null)

const sharersOf = (thread: Thread) => {
  const target = thread.worktree ? worktreeTarget(thread.worktree) : null
  return target === null ? [thread] : threadsOn(useWorkspace.getState().threads, target)
}

const refusesWhileRunning = (thread: Thread) => {
  const running = [thread, ...sharersOf(thread)].find((candidate) => candidate.turnStartedAt !== null)
  if (!running) return false
  const { title } = running
  toast.error(t`Stop the agent first`, {
    description:
      running.id === thread.id
        ? t`The thread is still running in this worktree.`
        : t`“${title}” is still running in this worktree.`
  })
  return true
}

export const mergeWorktree = async (threadId: string, squash: boolean) => {
  const thread = findThread(threadId)
  const project = thread ? projectOf(thread) : null
  const worktree = thread?.worktree
  if (!thread || !project || !worktree?.path || refusesWhileRunning(thread)) return false
  try {
    const result = await ipc.worktreeMerge(
      project.path,
      worktree.path,
      worktree.branch,
      worktree.base,
      squash,
      thread.title
    )
    const { base, commit } = result
    toast.success(t`Merged into ${base}`, { description: commit })
    return true
  } catch (error) {
    toast.error(t`Could not merge the worktree`, { description: errorText(error) })
    return false
  }
}

// The commit flow reports on the location in front, so the worktree comes to the front first.
export const createWorktreePullRequest = (threadId: string) => {
  const path = findThread(threadId)?.worktree?.path
  if (!path) return
  useWorkspace.getState().setActiveProjectKey(path)
  startCommit(path, 'createPr')
}

export const deleteThreadWorktree = async (threadId: string, force: boolean, options?: { keepBranch?: boolean }) => {
  const thread = findThread(threadId)
  const project = thread ? projectOf(thread) : null
  const worktree = thread?.worktree
  if (!thread || !project || !worktree || refusesWhileRunning(thread)) return false
  try {
    if (worktree.path) {
      const keepBranch = options?.keepBranch === true
      // Without a branch the remove leaves it alone; with one it deletes it only when merged.
      const { branchDeleted } = await ipc.worktreeRemove(
        project.path,
        worktree.root ?? worktree.path,
        keepBranch ? null : worktree.branch,
        keepBranch ? null : worktree.base,
        force
      )
      const { branch } = worktree
      toast.success(t`Worktree deleted`, {
        description: branchDeleted || keepBranch ? undefined : t`The branch ${branch} keeps its unmerged commits.`
      })
    }
  } catch (error) {
    toast.error(t`Could not delete the worktree`, { description: errorText(error) })
    return false
  }
  const target = worktreeTarget(worktree)
  if (target === null) leaveWorktree(threadId, project.path)
  else forgetWorktrees(new Set([target]))
  return true
}

export const offerWorktreeCleanup = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread?.worktree?.path) return
  if (sharersOf(thread).some((other) => other.archivedAt === null)) return
  toast(t`Thread archived`, {
    description: t`Its worktree is still on disk.`,
    action: {
      label: t`Delete worktree…`,
      onClick: () => useWorktreeDialog.getState().open({ kind: 'delete', threadId })
    }
  })
}

// Null while loading and for a folder that is not a git repository, which offers no worktree.
export const useBranches = (root: string | null) => {
  const [loaded, setLoaded] = useState<{ root: string; branches: GitBranches | null } | null>(null)

  useEffect(() => {
    if (root === null) return
    let isCurrent = true
    ipc.gitBranches(root).then(
      (branches) => {
        if (isCurrent) setLoaded({ root, branches })
      },
      () => {
        if (isCurrent) setLoaded({ root, branches: null })
      }
    )
    return () => {
      isCurrent = false
    }
  }, [root])

  return loaded !== null && loaded.root === root ? loaded.branches : null
}

export const defaultBase = (branches: GitBranches) => branches.current ?? branches.defaultBranch

// A git project starts in a worktree from its checked-out branch unless it opted out; a pick in the composer wins.
export const effectiveWorkspace = (
  picked: WorkspaceChoice | null,
  project: Project | null,
  branches: GitBranches | null
): WorkspaceChoice => {
  if (!project) return { kind: 'checkout' }
  if (picked?.kind === 'existing') return picked
  if (!branches) return { kind: 'checkout' }
  if (picked) return picked
  const base = defaultBase(branches)
  return startsInWorktree(project) && base !== null ? { kind: 'worktree', base } : { kind: 'checkout' }
}

const threadOfWorktree = (threads: Array<Thread>, path: string) =>
  threads.find((thread) => thread.worktree?.root === path || thread.worktree?.path === path) ?? null

// A worktree no thread uses anymore, or whose folder is gone, is stale.
export const isStaleWorktree = (entry: WorktreeEntry, threads: Array<Thread>) =>
  entry.missing || threadOfWorktree(threads, entry.path) === null

export const deleteListedWorktree = async (project: Project, entry: WorktreeEntry, force: boolean) => {
  const thread = threadOfWorktree(useWorkspace.getState().threads, entry.path)
  if (thread) return deleteThreadWorktree(thread.id, force)
  try {
    await ipc.worktreeRemove(project.path, entry.path, entry.branch, null, force)
    toast.success(t`Worktree deleted`)
    return true
  } catch (error) {
    toast.error(t`Could not delete the worktree`, { description: errorText(error) })
    return false
  }
}

export const localProjectOf = (thread: Thread) => {
  const project = projectOf(thread)
  return project && project.environmentId === undefined && thread.environmentId === undefined ? project : null
}

// Every thread that worked in a worktree that is gone moves to the project folder, and so does a view on it.
export const forgetWorktrees = (removed: ReadonlySet<string>) => {
  for (const thread of useWorkspace.getState().threads) {
    const project = localProjectOf(thread)
    if (!project || ![...removed].some((target) => worksIn(thread, target))) continue
    const path = thread.worktree?.path ?? null
    leaveWorktree(thread.id, project.path)
    const workspace = useWorkspace.getState()
    if (path !== null && workspace.activeProjectKey === path) workspace.setActiveProjectKey(project.id)
  }
}

// Called after the thread left the store; a worktree another thread still uses stays.
export const deleteWorktreeOfDeletedThread = async (thread: Thread, stopped: Promise<void> | undefined) => {
  const worktree = thread.worktree
  const target = worktree ? worktreeTarget(worktree) : null
  const project = localProjectOf(thread)
  if (!useSettings.getState().worktreeDeleteWithThread || target === null || !project) return
  const isShared = () => useWorkspace.getState().threads.some((other) => worksIn(other, target))
  if (isShared()) return
  await stopped
  // Another thread may have moved onto the worktree while this one stopped.
  if (isShared()) return
  try {
    const removed = await ipc.worktreeCleanup(project.path, [target], 'clean')
    if (removed.length === 0) {
      toast(t`The thread’s worktree was kept`, { description: t`It has uncommitted changes.` })
    }
  } catch (error) {
    toast.error(t`Could not delete the worktree`, { description: errorText(error) })
  }
}

type Candidates = { inactive: Array<string>; others: Array<string> }

// A worktree counts as inactive only when every thread on it is: a fork can share its source's worktree.
const cleanupCandidates = (threads: ReadonlyArray<Thread>, cutoff: number) => {
  const byProject = new Map<Project, Candidates>()
  const seen = new Set<string>()
  for (const thread of threads) {
    const target = thread.worktree ? worktreeTarget(thread.worktree) : null
    const project = target === null ? null : localProjectOf(thread)
    if (target === null || !project || seen.has(target)) continue
    seen.add(target)
    const sharers = threadsOn(threads, target)
    if (sharers.some((sharer) => sharer.turnStartedAt !== null)) continue
    const candidates = byProject.get(project) ?? { inactive: [], others: [] }
    if (Math.max(...sharers.map(lastActivityAt)) < cutoff) candidates.inactive.push(target)
    else candidates.others.push(target)
    byProject.set(project, candidates)
  }
  return byProject
}

const cleanUpWorktrees = async (now: number) => {
  const { worktreeDeleteMerged, worktreeDeleteInactive, worktreeInactiveDays } = useSettings.getState()
  if (!worktreeDeleteMerged && !worktreeDeleteInactive) return
  const cutoff = worktreeDeleteInactive ? now - worktreeInactiveDays * DAY_MS : 0
  const removed: Array<string> = []
  // Candidates are picked before the awaits below, so each call drops a worktree whose thread has started a turn since.
  const idle = (targets: Array<string>) => idleTargets(useWorkspace.getState().threads, targets)
  for (const [project, candidates] of cleanupCandidates(useWorkspace.getState().threads, cutoff)) {
    try {
      const inactive = idle(candidates.inactive)
      if (inactive.length > 0) removed.push(...(await ipc.worktreeCleanup(project.path, inactive, 'clean')))
      const others = worktreeDeleteMerged ? idle(candidates.others) : []
      if (others.length > 0) removed.push(...(await ipc.worktreeCleanup(project.path, others, 'merged')))
    } catch (error) {
      console.error(`Could not clean up the worktrees of ${project.name}`, error)
    }
  }
  if (removed.length === 0) return
  forgetWorktrees(new Set(removed))
  const count = removed.length
  toast(plural(count, { one: 'Deleted # worktree', other: 'Deleted # worktrees' }), {
    description: t`Their branches are kept. Change this in Settings → Worktrees.`
  })
}

// At launch, hourly, and when a cleanup switch is turned on; changing the days waits for the next hour.
export const watchWorktreeCleanup = () => {
  void cleanUpWorktrees(Date.now())
  const timer = setInterval(() => void cleanUpWorktrees(Date.now()), CLEANUP_INTERVAL_MS)
  const stopSettings = useSettings.subscribe((state, previous) => {
    const turnedOn =
      (state.worktreeDeleteMerged && !previous.worktreeDeleteMerged) ||
      (state.worktreeDeleteInactive && !previous.worktreeDeleteInactive)
    if (turnedOn) void cleanUpWorktrees(Date.now())
  })
  return () => {
    clearInterval(timer)
    stopSettings()
  }
}
