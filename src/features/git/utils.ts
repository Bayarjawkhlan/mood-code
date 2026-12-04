import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from 'sonner'

import { useAccounts } from '@/features/models/store'
import { useSettings } from '@/features/settings/store'
import {
  type AccountRef,
  type GitBranch,
  type GitFileStat,
  type GitNumstat,
  type GitStatus,
  ipc,
  type OpenTarget
} from '@/lib/ipc'

import { useGit } from './store'
import type { ChangedFile, ChangeGroup, CommitPlan, GitAction, GitChange } from './types'

export const gitChange = (code: string): GitChange => {
  if (code === '??') return 'untracked'
  if (code.includes('U')) return 'modified'
  if (code.includes('D')) return 'deleted'
  if (code.startsWith('A')) return 'added'
  if (code.startsWith('R') || code.startsWith('C')) return 'renamed'
  return 'modified'
}

const letterChange = (letter: string): GitChange => {
  switch (letter) {
    case '?':
      return 'untracked'
    case 'A':
      return 'added'
    case 'D':
      return 'deleted'
    case 'R':
    case 'C':
      return 'renamed'
    default:
      return 'modified'
  }
}

const byPath = (stats: Array<GitFileStat>) => new Map(stats.map((stat) => [stat.path, stat]))

export const changedFiles = (
  status: GitStatus,
  numstat: GitNumstat | null
): Record<ChangeGroup, Array<ChangedFile>> => {
  const stagedStats = byPath(numstat?.staged ?? [])
  const unstagedStats = byPath(numstat?.unstaged ?? [])
  const groups: Record<ChangeGroup, Array<ChangedFile>> = { staged: [], unstaged: [] }
  for (const file of status.files) {
    const [index = ' ', tree = ' '] = file.code
    if (index !== ' ' && index !== '?') {
      const stat = stagedStats.get(file.path)
      groups.staged.push({
        path: file.path,
        letter: index,
        change: letterChange(index),
        added: stat?.added ?? null,
        removed: stat?.removed ?? null
      })
    }
    if (tree !== ' ') {
      const stat = unstagedStats.get(file.path)
      groups.unstaged.push({
        path: file.path,
        letter: tree === '?' ? 'U' : tree,
        change: letterChange(tree),
        added: stat?.added ?? null,
        removed: stat?.removed ?? null
      })
    }
  }
  return groups
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const firstLine = (text: string) => text.split('\n')[0] ?? text

export const refreshAll = (root: string) => {
  void useGit.getState().refresh(root)
  void useGit.getState().loadOverview(root)
}

const runFileAction = async (root: string, verb: string, action: () => Promise<void>) => {
  try {
    await action()
  } catch (error) {
    toast.error(`Could not ${verb}`, { description: errorText(error) })
  }
  refreshAll(root)
}

export const stagePaths = (root: string, paths: Array<string>) =>
  runFileAction(root, 'stage', () => ipc.gitStage(root, paths))

export const unstagePaths = (root: string, paths: Array<string>) =>
  runFileAction(root, 'unstage', () => ipc.gitUnstage(root, paths))

export const discardPaths = (root: string, paths: Array<string>) =>
  runFileAction(root, 'discard changes', () => ipc.gitDiscard(root, paths))

const messageAccount = (): AccountRef => {
  const provider = useSettings.getState().defaultAgent
  const account = useAccounts.getState().defaultAccount(provider)
  return account ? { provider: account.provider, configDir: account.configDir } : { provider, configDir: null }
}

const planAction = (plan: CommitPlan): GitAction => (plan.openPr ? 'commitPushPr' : plan.push ? 'commitPush' : 'commit')

const hasStagedChanges = (status: GitStatus) =>
  status.files.some((file) => file.code[0] !== ' ' && file.code[0] !== '?')

// Runs with the toast already showing; throws with a message written for the toast.
const commitAndShip = async (root: string, message: string, plan: CommitPlan, toastId: string | number) => {
  toast.loading('Committing…', { id: toastId })
  const commit = await ipc.gitCommit(root, message, false)
  if (!plan.push) {
    toast.success(`Committed ${commit.hash}`, { id: toastId, description: commit.summary })
    return
  }
  toast.loading('Pushing…', { id: toastId })
  let pushed: Awaited<ReturnType<typeof ipc.gitPush>>
  try {
    pushed = await ipc.gitPush(root)
  } catch (error) {
    throw new Error(`Committed ${commit.hash}, but the push failed: ${errorText(error)}`)
  }
  const target = `${pushed.remote}/${pushed.branch}`
  if (!plan.openPr) {
    toast.success(`Committed ${commit.hash} and pushed to ${target}`, { id: toastId, description: commit.summary })
    return
  }
  toast.loading('Opening a pull request…', { id: toastId })
  let url: string
  try {
    url = await ipc.ghPrCreate(root)
  } catch (error) {
    throw new Error(`Pushed to ${target}, but gh could not open the pull request: ${errorText(error)}`)
  }
  await openUrl(url)
  toast.success('Pull request opened', { id: toastId, description: url })
}

export const commitFlow = async (root: string, plan: CommitPlan, editFirst: boolean) => {
  const git = useGit.getState()
  if (git.busy) return
  git.setBusy(planAction(plan))
  const toastId = toast.loading('Staging changes…')
  try {
    await ipc.gitStage(root, ['.'])
    if (!hasStagedChanges(await ipc.gitStatus(root))) {
      toast.info('Nothing to commit', { id: toastId, description: 'The working tree is clean.' })
      return
    }
    toast.loading('Writing commit message…', { id: toastId })
    let message: string
    try {
      const hint = useSettings.getState().commitStyleHint.trim()
      message = await ipc.gitGenerateCommitMessage(root, messageAccount(), hint === '' ? null : hint)
    } catch (error) {
      toast.error('Could not write the commit message', { id: toastId, description: errorText(error) })
      git.setDraft({ ...plan, message: '' })
      return
    }
    if (editFirst) {
      toast.dismiss(toastId)
      git.setDraft({ ...plan, message })
      return
    }
    await commitAndShip(root, message, plan, toastId)
  } catch (error) {
    toast.error(firstLine(errorText(error)), { id: toastId, description: errorText(error) })
  } finally {
    git.setBusy(null)
    refreshAll(root)
  }
}

export const commitDraft = async (root: string, message: string, plan: CommitPlan) => {
  const git = useGit.getState()
  if (git.busy) return
  git.setBusy(planAction(plan))
  git.setDraft(null)
  const toastId = toast.loading('Committing…')
  try {
    await commitAndShip(root, message, plan, toastId)
  } catch (error) {
    toast.error(firstLine(errorText(error)), { id: toastId, description: errorText(error) })
  } finally {
    git.setBusy(null)
    refreshAll(root)
  }
}

const runBusy = async (
  root: string,
  action: GitAction,
  pending: string,
  work: (toastId: string | number) => Promise<void>
) => {
  const git = useGit.getState()
  if (git.busy) return
  git.setBusy(action)
  const toastId = toast.loading(pending)
  try {
    await work(toastId)
  } catch (error) {
    toast.error(firstLine(errorText(error)), { id: toastId, description: errorText(error) })
  } finally {
    git.setBusy(null)
    refreshAll(root)
  }
}

export const pushOnly = (root: string) =>
  runBusy(root, 'push', 'Pushing…', async (toastId) => {
    const pushed = await ipc.gitPush(root)
    toast.success(`Pushed to ${pushed.remote}/${pushed.branch}`, {
      id: toastId,
      description: pushed.setUpstream ? 'Set as the upstream branch.' : undefined
    })
  })

// A remote branch checks out as the local branch of the same name, which git creates to track it.
export const localName = (branch: GitBranch) =>
  branch.isRemote ? branch.name.slice(branch.name.indexOf('/') + 1) : branch.name

export const checkoutBranch = (root: string, branch: GitBranch) => {
  const name = localName(branch)
  return runBusy(root, 'checkout', `Switching to ${name}…`, async (toastId) => {
    await ipc.gitCheckout(root, name)
    toast.success(`Switched to ${name}`, { id: toastId })
  })
}

export const createBranch = (root: string, name: string) =>
  runBusy(root, 'branch', `Creating ${name}…`, async (toastId) => {
    await ipc.gitCreateBranch(root, name, true)
    toast.success(`Created and switched to ${name}`, { id: toastId })
  })

export const openProjectIn = async (root: string, target: OpenTarget) => {
  try {
    await ipc.openIn(root, target)
  } catch (error) {
    toast.error('Could not open the project', { description: errorText(error) })
  }
}

export const formatCount = (value: number) => value.toLocaleString('en-US')
