import type { CommandOf, CommandResult, ErrorCode, GitPushView, Outcome } from '@mood-code/protocol'
import { useGit } from '@/features/git/store'
import { generateMessage, leavesOutCredits, localName, prOptions, refreshAll } from '@/features/git/utils'
import { isRunning, threadRootIn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import { isStaged, toGitBranchViews, toGitStatusView } from './git-views'

type GitCommand = CommandOf<
  | 'gitStatus'
  | 'gitDiff'
  | 'gitBranches'
  | 'gitGenerateMessage'
  | 'gitCommit'
  | 'gitPush'
  | 'gitDiscard'
  | 'gitSwitchBranch'
>

const ok = (result: CommandResult): Outcome => ({ status: 'ok', result })

const refuse = (code: ErrorCode, message: string): Outcome => ({
  status: 'error',
  error: { code, message, retryable: false }
})

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const failed = (error: unknown) => refuse('invalidState', errorText(error))

type Target = { thread: Thread; root: string }

const targetOf = (threadId: string): Target | Outcome => {
  const { threads, projects } = useWorkspace.getState()
  const thread = threads.find((candidate) => candidate.id === threadId && candidate.archivedAt === null)
  if (!thread) return refuse('notFound', `No thread ${threadId}`)
  if (thread.environmentId !== undefined) {
    return refuse('badRequest', 'Git runs only for threads on this computer, not on its environments.')
  }
  if (thread.projectId === null) return refuse('badRequest', 'This thread has no project.')
  if (thread.worktree && thread.worktree.path === null) {
    return refuse('invalidState', 'The worktree is made when the thread sends its first prompt.')
  }
  // Its folder is the project's own by now, and a commit from the phone must not land there.
  if (thread.removedWorktree) {
    return refuse('invalidState', 'The worktree comes back when the thread gets its next prompt.')
  }
  const root = threadRootIn(projects, thread)
  if (root === null) return refuse('notFound', 'This thread’s project was removed.')
  return { thread, root }
}

// Any agent working in the folder, not only this thread's, could have its files changed under it.
const blocker = (root: string): Outcome | null => {
  const { threads, projects } = useWorkspace.getState()
  if (threads.some((thread) => isRunning(thread) && threadRootIn(projects, thread) === root)) {
    return refuse('invalidState', 'An agent is working in this folder. Wait for its turn to end.')
  }
  const git = useGit.getState()
  if (git.busy && git.root === root) return refuse('invalidState', 'The computer is already running a git action.')
  return null
}

const refreshDesktop = (root: string) => {
  if (useGit.getState().root === root) refreshAll(root)
}

const status = async ({ thread, root }: Target) => {
  const current = await ipc.gitStatus(root)
  if (!current.isRepo) return ok({ type: 'gitStatus', status: toGitStatusView(current, null, null, false) })
  const [branches, stats] = await Promise.all([
    ipc.gitBranches(root).catch(() => null),
    ipc.gitChanges(root).catch(() => null)
  ])
  return ok({ type: 'gitStatus', status: toGitStatusView(current, branches, stats, thread.worktree !== undefined) })
}

const push = async (root: string, createPr: boolean): Promise<GitPushView> => {
  const pushed = await ipc.gitPush(root)
  const view = { remote: pushed.remote, branch: pushed.branch, setUpstream: pushed.setUpstream }
  if (!createPr) return { ...view, pullRequestUrl: null }
  const target = `${pushed.remote}/${pushed.branch}`
  try {
    return { ...view, pullRequestUrl: await ipc.ghPrCreate(root, prOptions(root)) }
  } catch (error) {
    const reason = errorText(error)
    throw new Error(`Pushed to ${target}, but gh could not open the pull request: ${reason}`, { cause: error })
  }
}

// Exactly the chosen files end up staged, so the commit holds them and nothing else.
const stageOnly = async (root: string, paths: Array<string>) => {
  const current = await ipc.gitStatus(root)
  const changed = new Set(current.files.map((file) => file.path))
  const unknown = paths.find((path) => !changed.has(path))
  if (unknown !== undefined) throw new Error(`${unknown} has no changes to commit.`)
  const chosen = new Set(paths)
  const others = current.files.filter((file) => isStaged(file) && !chosen.has(file.path)).map((file) => file.path)
  if (others.length > 0) await ipc.gitUnstage(root, others)
  await ipc.gitStage(root, paths)
}

const commit = async (root: string, command: CommandOf<'gitCommit'>) => {
  const current = await ipc.gitStatus(root)
  if (current.files.length === 0) return refuse('invalidState', 'Nothing to commit: the working tree is clean.')
  const paths = command.paths ?? null
  if (paths !== null && paths.length === 0) return refuse('badRequest', 'Choose at least one file to commit.')
  const message = command.message.trim() === '' ? await generateMessage(root) : command.message.trim()
  if (paths !== null) await stageOnly(root, paths)
  const made = await ipc.gitCommit(root, message, paths === null, false, leavesOutCredits())
  if (command.plan === 'commit') return ok({ type: 'gitCommit', hash: made.hash, summary: made.summary, push: null })
  try {
    const pushed = await push(root, command.plan === 'createPr')
    return ok({ type: 'gitCommit', hash: made.hash, summary: made.summary, push: pushed })
  } catch (error) {
    const reason = errorText(error)
    return refuse('invalidState', `Committed ${made.hash}, but the push failed: ${reason}`)
  }
}

// Staged changes are unstaged first so the whole file goes back to HEAD; a file git does not track goes to the Trash.
const discard = async (root: string, path: string) => {
  const before = (await ipc.gitStatus(root)).files.find((file) => file.path === path)
  if (!before) return refuse('notFound', `${path} has no changes.`)
  if (isStaged(before)) await ipc.gitUnstage(root, [path])
  const after = (await ipc.gitStatus(root)).files.find((file) => file.path === path)
  if (!after) return ok({ type: 'gitDiscard' })
  if (after.code === '??') {
    const trashed = await ipc.remoteFileTrash(root, [path])
    return trashed.status === 'ok' ? ok({ type: 'gitDiscard' }) : trashed
  }
  const { problem } = await ipc.gitDiscard(root, [path])
  if (problem !== null) return refuse('invalidState', problem)
  return ok({ type: 'gitDiscard' })
}

const switchBranch = async ({ thread, root }: Target, name: string) => {
  if (thread.worktree) return refuse('invalidState', 'This thread’s worktree stays on its own branch.')
  const { branches } = await ipc.gitBranches(root)
  const branch = branches.find((candidate) => candidate.name === name)
  if (!branch) return refuse('notFound', `No branch ${name}`)
  if (branch.isCurrent) return ok({ type: 'gitSwitchBranch' })
  await ipc.gitCheckout(root, localName(branch))
  return ok({ type: 'gitSwitchBranch' })
}

const mutate = async (root: string, work: () => Promise<Outcome>) => {
  const blocked = blocker(root)
  if (blocked) return blocked
  try {
    return await work()
  } catch (error) {
    return failed(error)
  } finally {
    refreshDesktop(root)
  }
}

export const handleGitCommand = async (command: GitCommand): Promise<Outcome> => {
  const target = targetOf(command.threadId)
  if ('status' in target) return target
  const { root } = target
  try {
    switch (command.type) {
      case 'gitStatus':
        return await status(target)
      case 'gitDiff': {
        const diff = await ipc.gitFilePatch(root, command.path)
        return ok({ type: 'gitDiff', path: command.path, ...diff })
      }
      case 'gitBranches': {
        const branches = await ipc.gitBranches(root)
        return ok({
          type: 'gitBranches',
          current: branches.current,
          defaultBranch: branches.defaultBranch,
          branches: toGitBranchViews(branches)
        })
      }
      case 'gitGenerateMessage':
        return ok({ type: 'gitGenerateMessage', message: await generateMessage(root) })
      case 'gitCommit':
        return await mutate(root, () => commit(root, command))
      case 'gitPush':
        return await mutate(root, async () => ok({ type: 'gitPush', push: await push(root, command.createPr) }))
      case 'gitDiscard':
        return await mutate(root, () => discard(root, command.path))
      case 'gitSwitchBranch':
        return await mutate(root, () => switchBranch(target, command.branch))
    }
  } catch (error) {
    return failed(error)
  }
}
