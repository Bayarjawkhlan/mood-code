import { t } from '@lingui/core/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import { refOf } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { commitInstanceOf, commitProvider } from '@/features/settings/utils'
import { repositoryRoot, uncommittedCount } from '@/features/worktrees/folder-branch'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type {
  GitBranch,
  GitCommitResult,
  GitDiffSummary,
  GitDiscarded,
  GitFile,
  GitStatus,
  InstanceRef,
  PrOptions
} from '@/lib/ipc'
import { useGit } from './store'
import type { ChangeGroup, ChangedFile, CommitPlan, GitAction, GitChange } from './types'
import { offerUndo, sayRefused } from './undo'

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

const CONFLICT_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

export const isConflict = (file: GitFile) => CONFLICT_CODES.has(file.code)

// Files with conflicts are in neither group: staging one says it is solved.
export const changedFiles = (status: GitStatus): Record<ChangeGroup, Array<ChangedFile>> => {
  const groups: Record<ChangeGroup, Array<ChangedFile>> = { staged: [], unstaged: [] }
  for (const file of status.files) {
    if (isConflict(file)) continue
    const [index = ' ', tree = ' '] = file.code
    if (index !== ' ' && index !== '?') {
      groups.staged.push({ path: file.path, letter: index === 'C' ? 'R' : index, change: letterChange(index) })
    }
    if (tree !== ' ') {
      groups.unstaged.push({ path: file.path, letter: tree === '?' ? 'U' : tree, change: letterChange(tree) })
    }
  }
  return groups
}

const hasStagedChanges = (status: GitStatus) =>
  status.files.some((file) => file.code[0] !== ' ' && file.code[0] !== '?')

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const firstLine = (text: string) => text.split('\n')[0] ?? text

export const formatCount = (value: number) => value.toLocaleString(i18n.locale)

export const refreshAll = (root: string) => {
  void useGit.getState().refresh(root)
  void useGit.getState().loadOverview(root)
}

// An action can end after the person went to another project, whose status must not give way to this one.
const refreshIfShown = (root: string) => {
  if (useGit.getState().root === root) refreshAll(root)
}

// The status changes after every file system event, and the ahead count and diff summary move with it.
export const useGitOverview = (root: string | null) => {
  const status = useGit((state) => (root !== null && state.root === root ? state.status : null))
  useEffect(() => {
    if (root !== null && status?.isRepo) void useGit.getState().loadOverview(root)
  }, [root, status])
}

// `git add` or a commit in a terminal changes no file of the project. In a worktree Git keeps its own files elsewhere,
// where nothing watches them, so coming back to the window asks again.
export const useFollowGit = (root: string | null) => {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void useGit.getState().refresh(root), 300)
    }
    const unlisten = ipc.onGitChanged(ask)
    window.addEventListener('focus', ask)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', ask)
      void unlisten.then((stop) => stop())
    }
  }, [root])
}

const runFileAction = async (root: string, failure: string, action: () => Promise<void>) => {
  try {
    await action()
  } catch (error) {
    toast.error(failure, { description: errorText(error) })
  }
  refreshIfShown(root)
}

type CheckoutInfo = { branch: string | null; summary: GitDiffSummary | null }

const NO_CHECKOUT: CheckoutInfo = { branch: null, summary: null }

// The Git tab's folder comes from the store; any other folder (an unfocused split's) is read on its own.
export const useCheckoutInfo = (root: string | null, reloadKey?: unknown): CheckoutInfo => {
  const isTracked = useGit((state) => root !== null && state.root === root)
  const trackedBranch = useGit((state) =>
    root !== null && state.root === root ? (state.status?.branch ?? null) : null
  )
  const trackedSummary = useGit((state) => (root !== null && state.root === root ? state.summary : null))

  const [loaded, setLoaded] = useState<(CheckoutInfo & { root: string }) | null>(null)

  useGitOverview(root)

  useEffect(() => {
    if (root === null || isTracked) return
    let isCurrent = true
    void Promise.all([
      ipc.gitBranches(root).then(
        (branches) => branches.current,
        () => null
      ),
      ipc.gitDiffSummary(root).catch(() => null)
    ]).then(([branch, summary]) => {
      if (isCurrent) setLoaded({ root, branch, summary })
    })
    return () => {
      isCurrent = false
    }
  }, [root, isTracked, reloadKey])

  if (root === null) return NO_CHECKOUT
  if (isTracked) return { branch: trackedBranch, summary: trackedSummary }
  return loaded?.root === root ? loaded : NO_CHECKOUT
}

export const stagePaths = (root: string, paths: Array<string>) =>
  runFileAction(root, t`Could not stage`, () => ipc.gitStage(root, paths))

export const unstagePaths = (root: string, paths: Array<string>) =>
  runFileAction(root, t`Could not unstage`, () => ipc.gitUnstage(root, paths))

// Only the files that were left alone are tried again.
const undoOf = (root: string, items: Array<GitDiscarded>) => {
  let waiting = items
  return async () => {
    const left = await ipc.gitDiscardUndo(root, waiting)
    waiting = waiting.filter(({ path }) => left.some((file) => file.path === path))
    refreshAll(root)
    if (left.length === 0) return true
    const names = left.map(({ path }) => path).join(', ')
    const texts = left.flatMap(({ text }) => (text === null ? [] : [text]))
    sayRefused(t`Not undone, because the file changed since: ${names}`, texts.length > 0 ? texts.join('\n') : null)
    return false
  }
}

export const discardPaths = (root: string, paths: Array<string>) =>
  runFileAction(root, t`Could not discard changes`, async () => {
    const { items, problem } = await ipc.gitDiscard(root, paths)
    if (problem !== null) {
      const names = items.map(({ path }) => path).join(', ')
      offerUndo(t`Discarded all the same: ${names}`, undoOf(root, items))
      throw new Error(problem)
    }
    const name = paths[0]?.split('/').pop() ?? ''
    if (items.length > 0) offerUndo(t`Discarded the changes to ${name}`, undoOf(root, items))
  })

type Step = (text: string) => void

// One action at a time; its step text shows on its button, failures go to a toast.
export const runAction = async (root: string, action: GitAction, work: (step: Step) => Promise<void>) => {
  const git = useGit.getState()
  if (git.busy) return
  git.setBusy({ action, step: null })
  try {
    await work((step) => useGit.getState().setBusy({ action, step }))
  } catch (error) {
    toast.error(firstLine(errorText(error)), { description: errorText(error) })
  } finally {
    useGit.getState().setBusy(null)
    refreshIfShown(root)
  }
}

const messageAgent = (): { account: InstanceRef; model: string | null } => {
  const { commitAgent, commitInstance, defaultAgent, commitModel } = useSettings.getState()
  const provider = commitProvider(commitAgent, defaultAgent)
  const instance = commitInstanceOf(provider, commitInstance, useProviders.getState().instances)
  return {
    account: instance ? refOf(instance) : { provider, configDir: null },
    model: commitAgent === 'default' || commitModel === '' ? null : commitModel
  }
}

export const leavesOutCredits = () => useSettings.getState().agentCredits === 'leaveOut'

let mentionIn: (root: string) => PrOptions['mention'] = () => null

export const setPrMention = (mention: typeof mentionIn) => {
  mentionIn = mention
}

export const prOptions = (root: string): PrOptions => {
  const { prDraft, prUseTemplate, prFillWithAgent } = useSettings.getState()
  return {
    draft: prDraft,
    useTemplate: prUseTemplate,
    describeWith: prFillWithAgent ? messageAgent() : null,
    leaveOutCredits: leavesOutCredits(),
    mention: mentionIn(root)
  }
}

export const generateMessage = (root: string) => {
  const { account, model } = messageAgent()
  const hint = useSettings.getState().commitStyleHint.trim()
  return ipc.gitGenerateCommitMessage(root, account, model, hint === '' ? null : hint)
}

export const generateIntoBox = (root: string) =>
  runAction(root, 'generate', async () => {
    const before = useGit.getState().messages[root] ?? ''
    const message = await generateMessage(root)
    // Typing during a slow generation wins over its output.
    if ((useGit.getState().messages[root] ?? '') === before) useGit.getState().setMessage(root, message)
  })

// `feat(git): Add the Git tab` → `feat/add-the-git-tab`.
const featureBranchName = (message: string) => {
  const summary = message.split('\n')[0] ?? ''
  const match = /^([a-zA-Z]+)(?:\([^)]*\))?!?:\s*(.*)$/.exec(summary)
  const type = match?.[1]?.toLowerCase() ?? 'feat'
  const words = (match?.[2] ?? summary)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 6)
  const slug = words.join('-').slice(0, 48).replace(/-+$/, '')
  return `${type}/${slug === '' ? 'change' : slug}`
}

const unusedBranchName = (name: string, branches: Array<GitBranch>) => {
  const taken = new Set(branches.map((branch) => localName(branch)))
  if (!taken.has(name)) return name
  let suffix = 2
  while (taken.has(`${name}-${suffix}`)) suffix += 1
  return `${name}-${suffix}`
}

const ship = async (root: string, plan: CommitPlan, step: Step, commit: GitCommitResult | null) => {
  const hash = commit?.hash ?? ''
  step(t`Pushing…`)
  let pushed: Awaited<ReturnType<typeof ipc.gitPush>>
  try {
    pushed = await ipc.gitPush(root)
  } catch (error) {
    const reason = errorText(error)
    throw new Error(commit ? t`Committed ${hash}, but the push failed: ${reason}` : reason, { cause: error })
  }
  const target = `${pushed.remote}/${pushed.branch}`
  if (plan !== 'createPr') {
    toast.success(commit ? t`Committed ${hash} and pushed to ${target}` : t`Pushed to ${target}`, {
      description: commit?.summary ?? (pushed.setUpstream ? t`Set as the upstream branch.` : undefined)
    })
    return
  }
  step(t`Opening pull request…`)
  let url: string
  try {
    url = await ipc.ghPrCreate(root, prOptions(root))
  } catch (error) {
    const reason = errorText(error)
    throw new Error(t`Pushed to ${target}, but gh could not open the pull request: ${reason}`, { cause: error })
  }
  if (useSettings.getState().prOpenInBrowser) {
    await openUrl(url)
    toast.success(t`Pull request opened`, { description: url })
    return
  }
  toast.success(t`Pull request created`, {
    description: url,
    action: { label: t`Open`, onClick: () => void openUrl(url) }
  })
}

const commitAndShip = async (root: string, message: string, plan: CommitPlan, stageAll: boolean, step: Step) => {
  step(t`Committing…`)
  const commit = await ipc.gitCommit(root, message, stageAll, false, leavesOutCredits())
  if (plan === 'commit') {
    const { hash } = commit
    toast.success(t`Committed ${hash}`, { description: commit.summary })
    return
  }
  await ship(root, plan, step, commit)
}

// With something staged only the staged changes are committed; otherwise every change is.
const runCommit = (root: string, plan: CommitPlan, onFeatureBranch: boolean) =>
  runAction(root, plan, async (step) => {
    const status = await ipc.gitStatus(root)
    if (status.files.length === 0) {
      if (plan === 'commit') {
        toast.info(t`Nothing to commit`, { description: t`The working tree is clean.` })
        return
      }
      await ship(root, plan, step, null)
      return
    }
    const typed = (useGit.getState().messages[root] ?? '').trim()
    let message = typed
    if (message === '') {
      step(t`Writing message…`)
      message = await generateMessage(root)
    }
    if (onFeatureBranch) {
      step(t`Creating branch…`)
      const branches = await ipc.gitBranches(root)
      const name = unusedBranchName(featureBranchName(message), branches.branches)
      await ipc.gitCreateBranch(root, name, true)
      toast.success(t`Switched to a new branch ${name}`)
    }
    if (typed === '' && useSettings.getState().commitEditFirst) {
      useGit.getState().setDraft({ plan, message })
      return
    }
    await commitAndShip(root, message, plan, !hasStagedChanges(status), step)
    if (typed !== '') useGit.getState().setMessage(root, '')
  })

export const startCommit = (root: string, plan: CommitPlan) => {
  const git = useGit.getState()
  if (git.busy) return
  const branch = git.status?.branch ?? null
  const hasChanges = (git.status?.files.length ?? 0) > 0
  const isDefault = branch !== null && branch === git.branches?.defaultBranch
  if (isDefault && hasChanges && useSettings.getState().commitAskDefaultBranch) {
    git.setGuard({ plan, branch })
    return
  }
  void runCommit(root, plan, false)
}

export const resolveGuard = (root: string, choice: 'abort' | 'commitHere' | 'featureBranch') => {
  const { guard, setGuard } = useGit.getState()
  setGuard(null)
  if (!guard || choice === 'abort') return
  void runCommit(root, guard.plan, choice === 'featureBranch')
}

export const commitDraft = (root: string, message: string, plan: CommitPlan) => {
  useGit.getState().setDraft(null)
  return runAction(root, plan, async (step) => {
    const status = await ipc.gitStatus(root)
    await commitAndShip(root, message, plan, !hasStagedChanges(status), step)
  })
}

export const amendLastCommit = (root: string) =>
  runAction(root, 'amend', async (step) => {
    const typed = (useGit.getState().messages[root] ?? '').trim()
    const status = await ipc.gitStatus(root)
    if (typed === '' && !hasStagedChanges(status)) {
      toast.info(t`Nothing to amend`, { description: t`Stage changes or type a new message first.` })
      return
    }
    step(t`Amending…`)
    const commit = await ipc.gitCommit(root, typed, false, true, false)
    const { hash } = commit
    toast.success(t`Amended ${hash}`, { description: commit.summary })
    if (typed !== '') useGit.getState().setMessage(root, '')
  })

export const pushOnly = (root: string) => runAction(root, 'push', (step) => ship(root, 'commitPush', step, null))

export const initRepository = (root: string) =>
  runAction(root, 'init', async () => {
    await ipc.gitInit(root)
    toast.success(t`Initialized a git repository`)
  })

// A remote branch checks out as the local branch of the same name, which git creates to track it.
export const localName = (branch: GitBranch) =>
  branch.isRemote ? branch.name.slice(branch.name.indexOf('/') + 1) : branch.name

export const checkoutBranch = (root: string, branch: GitBranch) => {
  const name = localName(branch)
  return runAction(root, 'checkout', async () => {
    await ipc.gitCheckout(root, name)
    toast.success(t`Switched to ${name}`)
  })
}

// True once the folder is on the branch. Uncommitted work never moves to another branch with it.
export const switchForThread = async (root: string, branch: string) => {
  if (useGit.getState().busy) {
    toast.error(t`Wait for the running Git action to finish`)
    return false
  }
  let isOnBranch = false
  await runAction(root, 'checkout', async () => {
    const branches = await ipc.gitBranches(root)
    if (branches.current !== branch) {
      const repository = repositoryRoot(branches)
      if (repository === null) throw new Error(t`This folder is on no branch. Switch it in the Git tab first.`)
      if (uncommittedCount(await ipc.gitStatus(repository)) > 0)
        throw new Error(t`Commit or stash the changes in this folder before it switches to ${branch}`)
      await ipc.gitCheckout(root, branch)
    }
    isOnBranch = true
  })
  return isOnBranch
}

export const createBranch = (root: string, name: string) =>
  runAction(root, 'branch', async () => {
    await ipc.gitCreateBranch(root, name, true)
    toast.success(t`Created and switched to ${name}`)
  })
