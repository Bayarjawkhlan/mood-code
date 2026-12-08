import { plural, t } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { startCommit } from '@/features/git/utils'
import { useLayout } from '@/features/shell/store'
import { commandInput, openCommandTab } from '@/features/terminal/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, Thread, ThreadWorktree } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { GitBranches, WorktreeEntry, WorktreeState } from '@/lib/ipc'
import { BRANCH_PREFIX } from './constants'
import { worktreeSlug } from './names'
import { useWorktreeDialog } from './store'
import type { WorkspaceChoice } from './types'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const findThread = (threadId: string) => useWorkspace.getState().threads.find((thread) => thread.id === threadId)

const projectOf = (thread: Thread) =>
  useWorkspace.getState().projects.find((project) => project.id === thread.projectId) ?? null

export const newThreadWorktree = (text: string, base: string): ThreadWorktree => ({
  base,
  branch: `${BRANCH_PREFIX}${worktreeSlug(text, newId())}`,
  path: null,
  root: null
})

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
  const slug = worktree.branch.slice(BRANCH_PREFIX.length)
  const promise = ipc
    .worktreeCreate(project.path, project.id, slug, worktree.base)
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

export const readWorktreeState = async (thread: Thread): Promise<WorktreeState | null> => {
  const path = thread.worktree?.path
  if (!path) return null
  return ipc.worktreeState(path, thread.worktree?.base ?? null).catch(() => null)
}

const refusesWhileRunning = (thread: Thread) => {
  if (thread.turnStartedAt === null) return false
  toast.error(t`Stop the agent first`, { description: t`The thread is still running in this worktree.` })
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

export const deleteThreadWorktree = async (threadId: string, force: boolean) => {
  const thread = findThread(threadId)
  const project = thread ? projectOf(thread) : null
  const worktree = thread?.worktree
  if (!thread || !project || !worktree || refusesWhileRunning(thread)) return false
  try {
    if (worktree.path) {
      const { branchDeleted } = await ipc.worktreeRemove(
        project.path,
        worktree.root ?? worktree.path,
        worktree.branch,
        worktree.base,
        force
      )
      const { branch } = worktree
      toast.success(t`Worktree deleted`, {
        description: branchDeleted ? undefined : t`The branch ${branch} keeps its unmerged commits.`
      })
    }
  } catch (error) {
    toast.error(t`Could not delete the worktree`, { description: errorText(error) })
    return false
  }
  const workspace = useWorkspace.getState()
  workspace.changeThread(threadId, ({ worktree: _gone, ...rest }) => rest)
  if (worktree.path !== null && workspace.activeProjectKey === worktree.path) {
    workspace.setActiveProjectKey(project.id)
  }
  return true
}

export const offerWorktreeCleanup = (threadId: string) => {
  const thread = findThread(threadId)
  if (!thread?.worktree?.path) return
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

// A project set to start in a worktree does so from its checked-out branch; a pick in the composer wins.
export const effectiveWorkspace = (
  picked: WorkspaceChoice | null,
  project: Project | null,
  branches: GitBranches | null
): WorkspaceChoice => {
  if (!project || !branches) return { kind: 'checkout' }
  if (picked) return picked
  const base = defaultBase(branches)
  return project.worktreeByDefault === true && base !== null ? { kind: 'worktree', base } : { kind: 'checkout' }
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
