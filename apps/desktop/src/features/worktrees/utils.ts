import { plural, t } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { isLimited, worksFor } from '@/features/bots/caps'
import { useGit } from '@/features/git/store'
import { startCommit } from '@/features/git/utils'
import { needsYesToCheck } from '@/features/jobs/asker'
import { isHeldByJob, useJobs } from '@/features/jobs/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { isWorktreePinned, useRail } from '@/features/sidebar/store'
import { commandInput, openCommandTab } from '@/features/terminal/utils'
import { pruneSnapshots } from '@/features/threads/recordings'
import { withoutFileSnapshots } from '@/features/threads/snapshots'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, RemovedWorktree, Thread, ThreadWorktree } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type {
  CreatedWorktree,
  GitBranches,
  IgnoredFiles,
  WorktreeCleanup,
  WorktreeCleanupRule,
  WorktreeEntry,
  WorktreeState,
  WorktreeTips
} from '@/lib/ipc'
import { CLEANUP_INTERVAL_MS, DAY_MS, UNUSED_IDLE_MS } from './constants'
import { addSetupTab, closeSetupTabs, isInUse, isOpenIn, onInUseChange } from './in-use'
import { startsInWorktree } from './migrate'
import { worktreeSlug } from './names'
import { holdTurnsWhile, isBeingRead, isBeingRemoved, leftWorktree, removalOf } from './removal'
import { useWorktreeDialog } from './store'
import { isInside, isSettledTarget, settledSince, threadsOn, unusedTargets, worksIn, worktreeTarget } from './targets'
import type { UnusedWorktree, WorkspaceChoice } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

// The owner's ignored files, such as `.env`, stay out of a worktree that somebody else's request is worked on in.
const leavesPrivate = (threadId: string) => {
  const job = useJobs.getState().jobs.find((candidate) => candidate.threadId === threadId)
  const thread = findThread(threadId)
  return (job !== undefined && needsYesToCheck(job)) || (thread !== undefined && isLimited(worksFor(thread)))
}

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

// It comes back at the same place, so its turns can still be rolled back, and a thread that only waited was not active.
const leaveUnusedWorktree = (threadId: string, removedWorktree: RemovedWorktree) => {
  useWorkspace.setState(({ threads }) => ({
    threads: threads.map((thread) => {
      if (thread.id !== threadId) return thread
      const { worktree: _gone, cwd: _folder, ...rest } = thread
      // Turns on another computer use the project folder, as in `leaveWorktree`.
      if (rest.runsOn !== undefined) return { ...rest, items: withoutFileSnapshots(rest.items) }
      return { ...rest, removedWorktree }
    })
  }))
  return leftWorktree(threadId)
}

// Turn snapshots are of the worktree's files, so they go with it instead of being restored onto the project folder.
const leaveWorktree = async (threadId: string, projectPath: string, removedWorktree?: RemovedWorktree) => {
  useWorkspace.getState().changeThread(threadId, ({ worktree: _gone, cwd: _folder, ...rest }) => ({
    ...rest,
    // Turns on another computer use the project folder, so such a thread has no worktree to get back.
    ...(removedWorktree && rest.runsOn === undefined && { removedWorktree }),
    ...(rest.parent && { parent: { ...rest.parent, unmerged: undefined } }),
    items: withoutFileSnapshots(rest.items)
  }))
  await Promise.all([
    // The agent's process still sits in the deleted folder, also when the worktree is made again at the same path.
    leftWorktree(threadId),
    pruneSnapshots(projectPath, threadId)
  ])
}

const runSetup = (project: Project, path: string, isShown: boolean) => {
  const command = project.worktreeSetup?.trim()
  if (!command) return
  const { tabId, paneId } = openCommandTab(t`Worktree setup`, path, path, commandInput(command))
  addSetupTab(paneId, tabId, path)
  if (isShown) useLayout.getState().setTerminalOpen(true)
}

const freshWorktree = ({ branch, path, root, start }: CreatedWorktree) => ({
  branch,
  path,
  root,
  start,
  unused: true as const
})

const creating = new Map<string, Promise<string>>()

// `isShown` false keeps the terminal closed for a thread nobody is looking at.
export const createThreadWorktree = (
  thread: Thread,
  project: Project,
  { isShown = true, remote = 'asSet' }: { isShown?: boolean; remote?: 'asSet' | 'whenAhead' | 'never' } = {}
) => {
  const running = creating.get(thread.id)
  if (running) return running
  const worktree = thread.worktree
  if (!worktree) return Promise.resolve(project.path)
  const { worktreeLocation, worktreeFromRemote, keepMainUpToDate } = useSettings.getState()
  const promise = ipc
    .worktreeCreate(project.path, project.id, worktree.branch, worktree.base, {
      location: worktreeLocation,
      fromRemote: worktreeFromRemote && remote !== 'never',
      keepMainUpToDate,
      keepsLocal: remote === 'whenAhead',
      forBot: thread.bot?.role === 'worker',
      leavesPrivate: leavesPrivate(thread.id)
    })
    .then((made) => {
      useWorkspace.getState().updateThread(thread.id, {
        worktree: { ...worktree, ...freshWorktree(made) }
      })
      useWorkspace.getState().updateProject(project.id, { hadWorktree: true })
      runSetup(project, made.path, isShown)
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

const lastPart = (branch: string) => branch.split('/').at(-1) ?? branch

// How `git/worktrees.rs` begins the error for a worktree whose folder is taken.
const FOLDER_IS_TAKEN = 'A folder already exists at'

const defaultStart = ({ branches, defaultBranch }: GitBranches) => {
  if (defaultBranch === null) return null
  const found =
    branches.find(({ name, isRemote }) => !isRemote && name === defaultBranch) ??
    branches.find(({ name, isRemote }) => isRemote && name.endsWith(`/${defaultBranch}`))
  return found ? { base: defaultBranch, from: found.name } : null
}

type Remade = {
  worktree: ThreadWorktree & { path: string }
  notice: string | null
}

const bringBackExactly = async (threadId: string, project: Project, removed: RemovedWorktree): Promise<Remade> => {
  const { base, branch, exact } = removed
  if (!exact) return checkOutAgain(threadId, project, removed)
  const { worktree, branchTaken, folderTaken } = await ipc.worktreeBringBack(
    project.path,
    exact.root,
    branch,
    exact.start
  )
  if (worktree === null) return checkOutAgain(threadId, project, removed)
  const { branch: name, root } = worktree
  const notices = [
    ...(branchTaken
      ? [t`The worktree is back on the new branch ${name}, because the name ${branch} is taken now.`]
      : []),
    ...(folderTaken ? [t`The worktree is back in ${root}, because something else is in its old folder now.`] : [])
  ]
  return { worktree: { base, ...freshWorktree(worktree) }, notice: notices.length > 0 ? notices.join(' ') : null }
}

// `worktreeCreate` only makes new branches, so the worktree starts on a stand-in and then switches to its own branch.
// The stand-in has the same last part, so the folder is the one the agent's session knows.
const checkOutAgain = async (
  threadId: string,
  project: Project,
  { base, branch }: RemovedWorktree
): Promise<Remade> => {
  const {
    worktreeLocation: location,
    worktreeFromRemote,
    worktreeBranchPrefix,
    keepMainUpToDate
  } = useSettings.getState()
  const create = (name: string, from: string, isNew: boolean) =>
    ipc.worktreeCreate(project.path, project.id, name, from, {
      location,
      fromRemote: isNew && worktreeFromRemote,
      keepMainUpToDate: isNew && keepMainUpToDate,
      keepsLocal: true,
      leavesPrivate: leavesPrivate(threadId)
    })
  const otherName = () => worktreeSlug(lastPart(branch), newId())
  // A folder left at the old path may hold somebody's files, so the worktree goes beside it.
  const createBeside = async (group: string, from: string, isNew = false) => {
    try {
      return { made: await create(`${group}${lastPart(branch)}`, from, isNew), beside: '' }
    } catch (error) {
      if (!errorText(error).startsWith(FOLDER_IS_TAKEN)) throw error
      const made = await create(`${group}${otherName()}`, from, isNew)
      return { made, beside: ` ${t`Its old folder is still there, so it has a new one.`}` }
    }
  }
  const listed = await ipc.gitBranches(project.path)
  const kept = listed.branches.find((candidate) => !candidate.isRemote && candidate.name === branch)
  if (!kept) {
    const group = branch.slice(0, branch.length - lastPart(branch).length)
    try {
      const { made, beside } = await createBeside(group, base, true)
      const notice = t`The worktree was removed and its branch ${branch} is gone. It is made again from ${base}.`
      return { worktree: { base, ...freshWorktree(made) }, notice: notice + beside }
    } catch (error) {
      // The base can also be a commit, which no list of branches has, so it is tried first.
      const start = listed.branches.some((candidate) => candidate.name === base) ? null : defaultStart(listed)
      if (start === null || start.base === base) throw error
      const { made, beside } = await createBeside(group, start.from, true)
      const { from } = start
      const notice = t`The worktree was removed, and its branch ${branch} and ${base} are gone. It is made again from the default branch ${from}.`
      return { worktree: { base: start.base, ...freshWorktree(made) }, notice: notice + beside }
    }
  }
  if (kept.worktreePath !== null) {
    const made = await create(`${worktreeBranchPrefix.trim()}${otherName()}`, branch, false)
    const { branch: name } = made
    const notice = t`The worktree was removed. It is made again on the new branch ${name}, because ${branch} is checked out elsewhere.`
    return { worktree: { base, ...freshWorktree(made) }, notice }
  }
  const { made, beside } = await createBeside(`again-${newId().slice(0, 8)}/`, branch)
  const { branch: standIn } = made
  await ipc.gitCheckout(made.root, branch).catch(async (error: unknown) => {
    await ipc.worktreeRemove(project.path, made.root, standIn, branch, true).catch(() => undefined)
    throw error
  })
  // No worktree has an empty path, so this deletes the merged stand-in and nothing else.
  await ipc
    .worktreeRemove(project.path, '', standIn, branch, false)
    .catch((error: unknown) => console.error(`Could not delete the branch ${standIn}`, error))
  const notice = t`The worktree was removed. It is made again from its branch ${branch}.`
  const { path, root } = made
  return { worktree: { base, branch, path, root, remadeAt: kept.committedAt }, notice: notice + beside }
}

const restoring = new Map<string, Promise<{ path: string; notice: string | null }>>()

// Every thread that worked there gets it back, so two of them never end up in two worktrees.
export const restoreWorktree = (threadId: string, project: Project, removed: RemovedWorktree) => {
  const key = `${project.id}/${removed.branch}`
  const running = restoring.get(key)
  if (running) return running
  const promise = bringBackExactly(threadId, project, removed)
    .then(({ worktree, notice }) => {
      const patch = { worktree, removedWorktree: undefined }
      useWorkspace.setState((state) => ({
        threads: state.threads.map((thread) =>
          thread.id !== threadId && thread.projectId === project.id && thread.removedWorktree?.branch === removed.branch
            ? { ...thread, ...patch }
            : thread
        )
      }))
      useWorkspace.getState().updateThread(threadId, patch)
      runSetup(project, worktree.path, removed.exact === undefined)
      return { path: worktree.path, notice }
    })
    .catch((error: unknown) => {
      const reason = errorText(error)
      throw new Error(t`Could not create the worktree: ${reason}`, { cause: error })
    })
    .finally(() => restoring.delete(key))
  restoring.set(key, promise)
  return promise
}

export const uncommittedLabel = (count: number) =>
  plural(count, { one: '# uncommitted change', other: '# uncommitted changes' })

export const unmergedLabel = (count: number) => plural(count, { one: '# unmerged commit', other: '# unmerged commits' })

export const looseLabel = (count: number) =>
  plural(count, { one: '# commit that is on no branch', other: '# commits that are on no branch' })

export const ignoredLabel = ({ count, complete }: IgnoredFiles) => {
  if (complete) {
    return count === 0
      ? null
      : plural(count, { one: '# ignored file would be lost', other: '# ignored files would be lost' })
  }
  return count === 0
    ? t`Not every ignored file could be checked`
    : plural(count, {
        one: 'At least # ignored file would be lost',
        other: 'At least # ignored files would be lost'
      })
}

export type WorktreeReading =
  | { state: WorktreeState; fingerprint: string | null; problem: null }
  | { state: null; fingerprint: null; problem: string | null }

const NOT_MADE: WorktreeReading = { state: null, fingerprint: null, problem: null }

type WorktreePlace = { path: string | null; target: string | null; base: string | null; branch: string | null }

// `path` is the project's folder in the worktree and `target` the worktree itself.
export const readWorktree = async (root: string | null, place: WorktreePlace): Promise<WorktreeReading> => {
  const { path, target, base, branch } = place
  if (root === null || path === null || target === null) return NOT_MADE
  try {
    // Before the counts, so that nothing written in between passes for something that was shown.
    const fingerprint = await ipc.jobFingerprint(target)
    const state = await ipc.worktreeState(root, path, base, branch)
    // The project's folder can be gone while the rest of the worktree is there.
    const isPartlyGone = !state.exists && fingerprint !== null
    const whole = isPartlyGone ? await ipc.worktreeState(root, target, base, branch) : state
    return { state: whole, fingerprint, problem: null }
  } catch (error) {
    return { ...NOT_MADE, problem: errorText(error) }
  }
}

const sharersOf = (thread: Thread) => {
  const target = thread.worktree ? worktreeTarget(thread.worktree) : null
  return target === null ? [thread] : threadsOn(useWorkspace.getState().threads, target)
}

const stillRead = () =>
  t`Mood Code is still handling what the last run changed in this worktree. Try again in a moment.`

export const runningProblem = (thread: Thread) => {
  const target = thread.worktree ? worktreeTarget(thread.worktree) : null
  if (target !== null && isBeingRead(target)) return stillRead()
  const running = [thread, ...sharersOf(thread)].find((candidate) => candidate.turnStartedAt !== null)
  if (!running) return null
  const { title } = running
  return running.id === thread.id
    ? t`The thread is still running in this worktree.`
    : t`“${title}” is still running in this worktree.`
}

const refusesWhileRunning = (thread: Thread) => {
  const problem = runningProblem(thread)
  if (problem !== null) toast.error(t`The worktree is in use`, { description: problem })
  return problem !== null
}

// Null without a worktree to merge or while an agent works in it; throws what Git says.
export const mergeThreadWorktree = async (threadId: string, squash: boolean, shown: WorktreeTips | null = null) => {
  const thread = findThread(threadId)
  const project = thread ? projectOf(thread) : null
  const worktree = thread?.worktree
  if (!thread || !project || !worktree?.path || runningProblem(thread) !== null) return null
  return ipc.worktreeMerge(project.path, worktree.path, worktree.branch, worktree.base, squash, thread.title, shown)
}

export const mergeWorktree = async (threadId: string, squash: boolean) => {
  const thread = findThread(threadId)
  if (!thread || refusesWhileRunning(thread)) return false
  try {
    const result = await mergeThreadWorktree(threadId, squash)
    if (result === null) return false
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

type Removal = {
  force: boolean
  // The fingerprint of what the user agreed to lose.
  shown?: string | null
  keepBranch?: boolean
  onRemoved?: (branchDeleted: boolean) => void
}

export const deleteThreadWorktree = async (
  threadId: string,
  force: boolean,
  options?: Pick<Removal, 'keepBranch' | 'shown'>
) => {
  const asked = findThread(threadId)
  if (asked) await removalOf(asked)
  const thread = findThread(threadId)
  if (!thread || !projectOf(thread) || (thread.worktree && refusesWhileRunning(thread))) return false
  const problem = await removeThreadWorktree(threadId, { ...options, force })
  if (problem !== null) toast.error(t`Could not delete the worktree`, { description: problem })
  return problem === null
}

// Resolves to why the worktree stays, for whoever asked to tell.
export const removeThreadWorktree = async (threadId: string, options: Removal): Promise<string | null> => {
  const asked = findThread(threadId)
  if (asked) await removalOf(asked)
  const thread = findThread(threadId)
  const project = thread ? projectOf(thread) : null
  if (!thread || !project) return t`Its thread or its project is gone.`
  const { worktree } = thread
  // The removal it waited for did the work.
  if (!worktree) return null
  const running = runningProblem(thread)
  if (running !== null) return running
  const target = worktreeTarget(worktree)
  if (target === null) {
    await leaveWorktree(threadId, project.path)
    return null
  }
  const { force, shown = null, keepBranch = false, onRemoved } = options
  try {
    await holdTurnsWhile(target, async () => {
      // Without a branch the remove leaves it alone; with one it deletes it only when merged.
      const { branchDeleted } = await ipc.worktreeRemove(
        project.path,
        target,
        keepBranch ? null : worktree.branch,
        keepBranch ? null : worktree.base,
        force,
        shown
      )
      onRemoved?.(branchDeleted)
      const { branch } = worktree
      toast.success(t`Worktree deleted`, {
        description: branchDeleted || keepBranch ? undefined : t`The branch ${branch} keeps its unmerged commits.`
      })
      await forgetWorktree(target, { remembers: false })
    })
    return null
  } catch (error) {
    return errorText(error)
  }
}

export const offerWorktreeCleanup = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread?.worktree?.path || thread.worktree.unused) return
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
// A new `check` reads them again, as coming back to the window does.
export const useBranches = (root: string | null, check = 0) => {
  const [loaded, setLoaded] = useState<{ root: string; branches: GitBranches | null } | null>(null)

  useEffect(() => {
    if (root === null) return
    let isCurrent = true
    const read = () =>
      void ipc.gitBranches(root).then(
        (branches) => {
          if (isCurrent) setLoaded({ root, branches })
        },
        () => {
          if (isCurrent) setLoaded({ root, branches: null })
        }
      )
    read()
    window.addEventListener('focus', read)
    return () => {
      isCurrent = false
      window.removeEventListener('focus', read)
    }
  }, [root, check])

  return loaded !== null && loaded.root === root ? loaded.branches : null
}

// Null only for a project without a repository. One that Git cannot read throws, and so does one that had worktrees
// before: an agent must not end up in the project folder because a check failed.
export const projectBranches = async (project: Pick<Project, 'id' | 'path'>): Promise<GitBranches | null> => {
  try {
    return await ipc.gitBranches(project.path)
  } catch (error) {
    const { isRepo, problem } = await ipc.gitStatus(project.path)
    if (isRepo || problem !== null || hasHadWorktree(project.id)) throw error
    return null
  }
}

export const hasHadWorktree = (projectId: string) => {
  const { projects, threads } = useWorkspace.getState()
  return (
    projects.some((project) => project.id === projectId && project.hadWorktree === true) ||
    threads.some((thread) => thread.projectId === projectId && thread.worktree !== undefined)
  )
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

type Agreed = Required<Pick<Removal, 'force' | 'shown'>>

export const removeThreadlessWorktree = async (project: Project, entry: UnusedWorktree, { force, shown }: Agreed) => {
  if (isBeingRead(entry.path)) throw new Error(stillRead())
  const removed = await ipc.worktreeRemove(project.path, entry.path, entry.branch, null, force, shown)
  useRail.getState().dropWorktreePin(entry.path)
  return removed
}

export const deleteListedWorktree = async (project: Project, entry: UnusedWorktree, agreed: Agreed) => {
  const thread = threadOfWorktree(useWorkspace.getState().threads, entry.path)
  if (thread) return deleteThreadWorktree(thread.id, agreed.force, { shown: agreed.shown })
  try {
    await removeThreadlessWorktree(project, entry, agreed)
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

// Every thread that worked in a worktree that is gone moves to the project folder, and so does a view on it. After a
// cleanup the threads remember it, because the owner did not choose to go on without it.
// `gone` is the worktree before the removal: its thread may be deleted meanwhile, and a guest knows only the folder.
type Forgetting = {
  remembers: boolean
  gone?: ThreadWorktree
  wasUnused?: boolean
  exact?: RemovedWorktree['exact']
}

const worktreeAt = (target: string) =>
  threadsOn(useWorkspace.getState().threads, target).find((thread) => thread.worktree)?.worktree

const forgetWorktree = async (target: string, { remembers, gone, wasUnused = false, exact }: Forgetting) => {
  const removed = remembers && gone ? { base: gone.base, branch: gone.branch, ...(exact && { exact }) } : undefined
  useRail.getState().dropWorktreePin(target)
  const pruned: Array<Promise<void>> = []
  for (const thread of useWorkspace.getState().threads) {
    const project = localProjectOf(thread)
    if (!project || !worksIn(thread, target)) continue
    const path = thread.worktree?.path ?? null
    pruned.push(
      wasUnused && removed ? leaveUnusedWorktree(thread.id, removed) : leaveWorktree(thread.id, project.path, removed)
    )
    const workspace = useWorkspace.getState()
    if (path !== null && workspace.activeProjectKey === path) workspace.setActiveProjectKey(project.id)
  }
  // A turn that waited takes its own snapshot next, which a late prune would delete.
  await Promise.all(pruned)
}

// Null when the worktree was not ready or is already being removed. `isReady` runs right before the removal.
export const cleanUpWorktree = async (
  projectPath: string,
  target: string,
  rule: WorktreeCleanupRule,
  isReady: () => boolean,
  { remembers, gone = worktreeAt(target) }: Pick<Forgetting, 'remembers' | 'gone'> = { remembers: true }
): Promise<WorktreeCleanup | null> => {
  if (isBeingRemoved(target) || isBeingRead(target) || !isReady()) return null
  return holdTurnsWhile(target, async () => {
    const result = await ipc.worktreeCleanup(projectPath, target, rule)
    if (typeof rule === 'string') {
      if (result.kind === 'removed') await forgetWorktree(target, { remembers, gone })
      return result
    }
    const exact = { root: target, start: rule.unused.start }
    if (result.kind === 'removed' || (result.kind === 'gone' && !result.branchKept))
      await forgetWorktree(target, { remembers, gone, wasUnused: true, exact })
    // What is on the branch is not the start anymore, so the worktree is made again from the branch.
    else if (result.kind === 'branchKept' || result.kind === 'gone')
      await forgetWorktree(target, { remembers, gone, wasUnused: true })
    return result
  })
}

const markUnused = (target: string, isUnused: boolean) => {
  const isWrong = ({ worktree }: Thread) =>
    worktree !== undefined &&
    worktreeTarget(worktree) === target &&
    (isUnused ? !worktree.unused && worktree.start !== undefined : worktree.unused === true)
  if (!useWorkspace.getState().threads.some(isWrong)) return
  useWorkspace.setState(({ threads }) => ({
    threads: threads.map((thread) => {
      if (!thread.worktree || !isWrong(thread)) return thread
      const { unused: _old, ...worktree } = thread.worktree
      return { ...thread, worktree: { ...worktree, ...(isUnused && { unused: true as const }) } }
    })
  }))
}

// Null for a worktree whose branch Mood Code did not make, one whose start is not known, or one with a thread that has
// no project here, because only a project can bring a worktree back.
const unusedCheck = (target: string) => {
  const sharers = threadsOn(useWorkspace.getState().threads, target)
  if (sharers.some((thread) => !localProjectOf(thread))) return null
  const owner = sharers.find((thread) => thread.worktree?.start)
  const project = owner ? localProjectOf(owner) : null
  const { branch, start } = owner?.worktree ?? {}
  return project && branch !== undefined && start !== undefined ? { project, branch, start } : null
}

const isAtRest = ({ turnStartedAt, queue, limit, subThreads, parent }: Thread) =>
  turnStartedAt === null &&
  queue.length === 0 &&
  limit?.resumeAt == null &&
  parent?.unmerged === undefined &&
  !subThreads.some((sub) => sub.status === 'running')

// Stricter than `isProtected`: an open file, a waiting shell and a sub-thread that may still merge into it count too.
const isNeeded = (target: string) => {
  const { threads } = useWorkspace.getState()
  const sharers = threadsOn(threads, target)
  const ids = new Set(sharers.map((thread) => thread.id))
  const git = useGit.getState()
  return (
    isProtected(target) ||
    isOpenIn(target) ||
    (git.busy !== null && git.root !== null && isInside(git.root, target)) ||
    !sharers.every(isAtRest) ||
    threads.some((thread) => thread.parent && ids.has(thread.parent.threadId) && !isAtRest(thread))
  )
}

// Hiding goes on for one that has only ignored files, but one that cannot be removed for them has to be seen.
const shownForIgnored = new Set<string>()

const forgetGone = async (target: string, start: string, branchKept: boolean) => {
  const isIdle = threadsOn(useWorkspace.getState().threads, target).every((thread) => thread.turnStartedAt === null)
  if (!isIdle || isBeingRemoved(target)) return markUnused(target, false)
  const exact = branchKept ? undefined : { root: target, start }
  await holdTurnsWhile(target, () =>
    forgetWorktree(target, { remembers: true, gone: worktreeAt(target), wasUnused: true, exact })
  )
  closeSetupTabs(target)
}

// Never removes. A worktree that nobody can tell about has to be seen.
export const readUsage = async (target: string) => {
  if (isBeingRemoved(target)) return
  const check = unusedCheck(target)
  if (!check) return markUnused(target, false)
  const { project, branch, start } = check
  const usage = await ipc.worktreeUsage(project.path, target, branch, start).catch((error: unknown) => {
    console.error(`Could not tell whether the worktree ${target} is used`, error)
    return null
  })
  // A quit in the middle of a removal leaves the threads on a folder that is gone.
  if (usage?.kind === 'gone') return forgetGone(target, start, usage.branchKept)
  markUnused(target, usage?.kind === 'unused' && !shownForIgnored.has(target))
}

// False when it was not looked at, because something needs it or it is not due.
export const removeUnusedWorktree = async (target: string, isDue: () => boolean): Promise<boolean> => {
  const check = unusedCheck(target)
  if (!check) return false
  const { project, branch, start } = check
  try {
    const isReady = () => isDue() && !isNeeded(target)
    const result = await cleanUpWorktree(project.path, target, { unused: { branch, start } }, isReady)
    switch (result?.kind) {
      case undefined:
        return false
      case 'removed':
      case 'branchKept':
      case 'gone':
        closeSetupTabs(target)
        return true
      // Nothing was changed there, so it stays hidden and the hourly cleanup tries again.
      case 'used':
        if (result.by === 'process' || result.by === 'languageServer') return true
        break
      case 'ignoredFiles':
        shownForIgnored.add(target)
    }
    markUnused(target, false)
  } catch (error) {
    markUnused(target, false)
    console.error(`Could not remove the unused worktree ${target}`, error)
  }
  return true
}

export const unusedDueAt = (target: string) =>
  Math.max(...threadsOn(useWorkspace.getState().threads, target).map(lastActivityAt)) + UNUSED_IDLE_MS

// One at a time, so many worktrees never cost more than one `git status` at once. One that has to stay is still looked
// at: somebody may have worked in it by hand.
export const removeIdleUnusedWorktrees = async ({ checksAll }: { checksAll: boolean }) => {
  const isDue = (target: string) => unusedDueAt(target) <= Date.now()
  for (const target of unusedTargets(useWorkspace.getState().threads)) {
    if (!checksAll && !isDue(target)) continue
    if (!(await removeUnusedWorktree(target, () => isDue(target)))) await readUsage(target)
  }
}

export const inUseReason = () => t`A terminal is running there, or a file has unsaved text.`

export const keptReason = (result: Exclude<WorktreeCleanup, { kind: 'removed' }>) => {
  switch (result.kind) {
    case 'missing':
      return t`Its folder is already gone.`
    case 'uncommitted':
      return t`It has uncommitted changes.`
    case 'notMerged':
      return t`Its branch is not merged yet.`
    case 'unpushed':
      return t`It has commits that are not pushed.`
    case 'ignoredFiles':
      return ignoredLabel(result.ignored) ?? undefined
    case 'used':
    case 'branchKept':
    case 'gone':
      return undefined
  }
}

// Called after the thread left the store; a worktree another thread still uses stays.
export const deleteWorktreeOfDeletedThread = async (thread: Thread, stopped: Promise<void> | undefined) => {
  const worktree = thread.worktree
  const target = worktree ? worktreeTarget(worktree) : null
  const project = localProjectOf(thread)
  const removesAny = useSettings.getState().worktreeDeleteWithThread
  const wasUnused = worktree?.unused === true && worktree.start !== undefined
  if ((!removesAny && !wasUnused) || target === null || !project) return
  const isUnused = () =>
    !isWorktreePinned(target) && !useWorkspace.getState().threads.some((other) => worksIn(other, target))
  if (!isUnused()) return
  const tellKept = (description: string | undefined) => toast(t`The thread’s worktree was kept`, { description })
  await stopped
  try {
    if (worktree?.unused && worktree.start !== undefined) {
      const rule = { unused: { branch: worktree.branch, start: worktree.start } }
      const result = await cleanUpWorktree(project.path, target, rule, () => isUnused() && !isOpenIn(target), {
        remembers: true,
        gone: worktree
      })
      if (!removesAny || (result !== null && result.kind !== 'used' && result.kind !== 'ignoredFiles')) return
    }
    // Another thread may have moved onto the worktree while this one stopped.
    const result = await cleanUpWorktree(project.path, target, 'clean', () => isUnused() && !isInUse(target), {
      remembers: true,
      gone: worktree
    })
    if (result === null && isUnused() && isInUse(target)) tellKept(inUseReason())
    if (result === null || result.kind === 'removed' || result.kind === 'missing') return
    tellKept(keptReason(result))
  } catch (error) {
    toast.error(t`Could not delete the worktree`, { description: errorText(error) })
  }
}

export const isProtected = (target: string) =>
  isWorktreePinned(target) ||
  isInUse(target) ||
  threadsOn(useWorkspace.getState().threads, target).some(
    (thread) => thread.pinnedAt !== null || isHeldByJob(thread.id)
  )

// Tells about everything `isProtected` reads.
export const onProtectionChange = (listener: () => void) => {
  const stops = [
    useRail.subscribe(listener),
    useWorkspace.subscribe(listener),
    useJobs.subscribe(listener),
    onInUseChange(listener)
  ]
  return () => stops.forEach((stop) => stop())
}

const cleanupTargets = (threads: ReadonlyArray<Thread>) => {
  const targets = new Map<string, Project>()
  for (const thread of threads) {
    const target = thread.worktree ? worktreeTarget(thread.worktree) : null
    const project = target === null ? null : localProjectOf(thread)
    if (target !== null && project && !targets.has(target)) targets.set(target, project)
  }
  for (const target of targets.keys()) if (isProtected(target)) targets.delete(target)
  return targets
}

// A remade worktree is on a branch that may be merged already, so until the branch moves that says nothing about it.
const isAsRemade = async (project: Project, target: string) => {
  const remade = threadsOn(useWorkspace.getState().threads, target).find(
    (thread) => thread.worktree?.remadeAt
  )?.worktree
  if (!remade) return false
  const { branches } = await ipc.gitBranches(project.path)
  const branch = branches.find((candidate) => !candidate.isRemote && candidate.name === remade.branch)
  return branch?.committedAt === remade.remadeAt
}

const cleanUpWorktrees = async (now: number, { isScheduled }: { isScheduled: boolean }) => {
  const { worktreeDeleteMerged, worktreeDeleteInactive, worktreeInactiveDays } = useSettings.getState()
  const { worktreeWhenSettled, worktreeSettledDays } = useSettings.getState()
  const removesSettled = isScheduled && worktreeWhenSettled === 'remove'
  await removeIdleUnusedWorktrees({ checksAll: isScheduled })
  if (!worktreeDeleteMerged && !worktreeDeleteInactive && !removesSettled) return
  const isDue = (target: string) => {
    const since = removesSettled ? settledSince(useWorkspace.getState().threads, target) : null
    return since !== null && since + worktreeSettledDays * DAY_MS <= now
  }
  const cutoff = worktreeDeleteInactive ? now - worktreeInactiveDays * DAY_MS : 0
  // A worktree counts as inactive only when every thread on it is: a fork can share its source's worktree.
  const isInactive = (target: string) =>
    threadsOn(useWorkspace.getState().threads, target).every((thread) => lastActivityAt(thread) < cutoff)
  const isIdle = (target: string) => {
    const sharers = threadsOn(useWorkspace.getState().threads, target)
    return sharers.length > 0 && sharers.every((thread) => thread.turnStartedAt === null)
  }
  let count = 0
  for (const [target, project] of cleanupTargets(useWorkspace.getState().threads)) {
    // The first that applies is the one that lets the most go.
    const rule = isInactive(target) ? 'clean' : isDue(target) ? 'pushed' : worktreeDeleteMerged ? 'merged' : null
    if (rule === null) continue
    const isReady = () => isIdle(target) && !isProtected(target) && (rule !== 'pushed' || isDue(target))
    try {
      const isOpen = !isSettledTarget(useWorkspace.getState().threads, target)
      if (rule === 'merged' && isOpen && (await isAsRemade(project, target))) continue
      const result = await cleanUpWorktree(project.path, target, rule, isReady)
      if (result?.kind === 'removed') count += 1
    } catch (error) {
      console.error(`Could not clean up the worktree ${target}`, error)
    }
  }
  if (count === 0) return
  toast(plural(count, { one: 'Deleted # worktree', other: 'Deleted # worktrees' }), {
    description: t`Their branches are kept. Change this in Settings → Worktrees.`
  })
}

// The settled rule waits for the next hour when it is chosen, so the days can be set first.
export const watchWorktreeCleanup = () => {
  void cleanUpWorktrees(Date.now(), { isScheduled: true })
  const timer = setInterval(() => void cleanUpWorktrees(Date.now(), { isScheduled: true }), CLEANUP_INTERVAL_MS)
  const stopSettings = useSettings.subscribe((state, previous) => {
    const turnedOn =
      (state.worktreeDeleteMerged && !previous.worktreeDeleteMerged) ||
      (state.worktreeDeleteInactive && !previous.worktreeDeleteInactive)
    if (turnedOn) void cleanUpWorktrees(Date.now(), { isScheduled: false })
  })
  return () => {
    clearInterval(timer)
    stopSettings()
  }
}
