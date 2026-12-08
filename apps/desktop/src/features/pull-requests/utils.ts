import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useSettings } from '@/features/settings/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { useWorkspace } from '@/features/workspace/store'
import type { LinkedPullRequest, Project, Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { PrAction, PrBrief, PrCheck, PrRef } from '@/lib/ipc'
import { LINKED_REFRESH_MS, REPOS_CACHE_MS } from './constants'
import { findPullRequests, mentionsPullRequest, samePullRequest } from './links'
import { usePullRequests } from './store'
import type { ProjectRepo } from './types'

// Focus comes and goes as the user switches apps; one refresh per stretch is enough.
const FOCUS_REFRESH_GAP_MS = 30_000

const reposCache = new Map<string, { at: number; repos: Promise<Array<string>> }>()

const reposOf = (root: string) => {
  const cached = reposCache.get(root)
  if (cached && Date.now() - cached.at < REPOS_CACHE_MS) return cached.repos
  const repos = ipc.prRepos(root).catch(() => [])
  reposCache.set(root, { at: Date.now(), repos })
  return repos
}

// A repository shared by two projects belongs to the first; a checkout runs in its folder.
export const projectRepos = async (projects: ReadonlyArray<Project>): Promise<Array<ProjectRepo>> => {
  const lists = await Promise.all(projects.map((project) => reposOf(project.path)))
  const found: Array<ProjectRepo> = []
  projects.forEach((project, index) => {
    for (const repo of lists[index] ?? []) {
      if (found.some((known) => known.repo.toLowerCase() === repo.toLowerCase())) continue
      found.push({ repo, projectId: project.id, root: project.path })
    }
  })
  return found
}

const isGithubOn = () => useSettings.getState().scmProviders.includes('github')

export const openPullRequests = (detail: PrRef | null = null) => usePullRequests.getState().open(detail)

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const latestPullRequest = (thread: Pick<Thread, 'pullRequests'>) => thread.pullRequests?.at(-1) ?? null

const isReply = (thread: Thread, itemId: string | null) =>
  itemId !== null && thread.items.some((item) => item.id === itemId && item.kind === 'assistant')

// Leaves `updatedAt` alone: a pull request changing state on GitHub is not activity in the thread.
const changeLinks = (
  threadId: string,
  change: (links: Array<LinkedPullRequest>, thread: Thread) => Array<LinkedPullRequest>
) =>
  useWorkspace.setState((state) => ({
    threads: state.threads.map((thread) => {
      if (thread.id !== threadId) return thread
      const links = thread.pullRequests ?? []
      const next = change(links, thread)
      return next === links ? thread : { ...thread, pullRequests: next }
    })
  }))

const applyBriefs = (briefs: ReadonlyArray<PrBrief>) => {
  if (briefs.length === 0) return
  useWorkspace.setState((state) => ({
    threads: state.threads.map((thread) => {
      const links = thread.pullRequests
      if (!links?.some((link) => briefs.some((brief) => samePullRequest(link, brief)))) return thread
      return {
        ...thread,
        pullRequests: links.map((link) => {
          const brief = briefs.find((candidate) => samePullRequest(link, candidate))
          return brief
            ? { ...link, title: brief.title, state: brief.state, author: brief.author, createdAt: brief.createdAt }
            : link
        })
      }
    })
  }))
}

// `itemId` is the chat item the text came from, null for a sub-thread's.
export const linkPullRequests = async (threadId: string, root: string | null, itemId: string | null, text: string) => {
  if (root === null || !isGithubOn() || !mentionsPullRequest(text)) return
  const found = findPullRequests(text, await reposOf(root))
  if (found.length === 0) return
  const added: Array<PrRef> = []
  const linkedAt = Date.now()
  changeLinks(threadId, (links, thread) =>
    found.reduce((next, pr) => {
      const known = next.find((link) => samePullRequest(link, pr))
      if (!known) {
        added.push({ repo: pr.repo, number: pr.number })
        return [...next, { ...pr, itemId, linkedAt, title: null, state: null, author: null, createdAt: null }]
      }
      // A reply naming the pull request is what the user reads, so the card moves there from the command output.
      if (itemId !== known.itemId && isReply(thread, itemId) && !isReply(thread, known.itemId))
        return next.map((link) => (link === known ? { ...link, itemId } : link))
      return next
    }, links)
  )
  if (added.length > 0) applyBriefs(await ipc.prStates(added).catch(() => []))
}

const refreshLinkedPullRequests = async () => {
  if (!isGithubOn()) return
  const refs: Array<PrRef> = []
  for (const thread of useWorkspace.getState().threads) {
    if (thread.archivedAt !== null) continue
    for (const link of thread.pullRequests ?? []) {
      if (link.state === 'merged' || refs.some((ref) => samePullRequest(ref, link))) continue
      refs.push({ repo: link.repo, number: link.number })
    }
  }
  if (refs.length === 0) return
  applyBriefs(await ipc.prStates(refs).catch(() => []))
}

const OPEN_COMMAND: Command = {
  id: 'git.pullRequests',
  title: msg`Show pull requests`,
  category: 'General',
  defaultKeys: null,
  when: 'always',
  run: () => openPullRequests()
}

export const watchPullRequests = () => {
  let lastFocusRefresh = 0
  const syncCommand = (isOn: boolean) =>
    isOn ? registerCommands([OPEN_COMMAND]) : useShortcuts.getState().unregister([OPEN_COMMAND.id])
  const handleFocus = () => {
    if (Date.now() - lastFocusRefresh < FOCUS_REFRESH_GAP_MS) return
    lastFocusRefresh = Date.now()
    void refreshLinkedPullRequests()
  }
  syncCommand(isGithubOn())
  void refreshLinkedPullRequests()
  const timer = setInterval(() => void refreshLinkedPullRequests(), LINKED_REFRESH_MS)
  window.addEventListener('focus', handleFocus)
  const unsubscribe = useSettings.subscribe((state, previous) => {
    const isOn = state.scmProviders.includes('github')
    if (isOn === previous.scmProviders.includes('github')) return
    syncCommand(isOn)
    if (!isOn) usePullRequests.getState().close()
  })
  return () => {
    clearInterval(timer)
    window.removeEventListener('focus', handleFocus)
    unsubscribe()
  }
}

const actionText = (action: PrAction) => {
  switch (action.type) {
    case 'merge':
      return { progress: t`Merging…`, done: t`Merged` }
    case 'close':
      return { progress: t`Closing…`, done: t`Pull request closed` }
    case 'reopen':
      return { progress: t`Reopening…`, done: t`Pull request reopened` }
    case 'ready':
      return { progress: t`Marking ready for review…`, done: t`Ready for review` }
    case 'draft':
      return { progress: t`Converting to draft…`, done: t`Converted to draft` }
    case 'comment':
      return { progress: t`Commenting…`, done: t`Comment added` }
    case 'approve':
      return { progress: t`Approving…`, done: t`Approved` }
    case 'requestChanges':
      return { progress: t`Requesting changes…`, done: t`Changes requested` }
    case 'editReviewers':
      return { progress: t`Updating reviewers…`, done: t`Reviewers updated` }
    case 'editLabels':
      return { progress: t`Updating labels…`, done: t`Labels updated` }
    case 'updateBranch':
      return { progress: t`Updating branch…`, done: t`Branch updated` }
    case 'checkout':
      return { progress: t`Checking out…`, done: t`Checked out` }
    case 'rerunFailed':
      return { progress: t`Re-running failed checks…`, done: t`Failed checks re-running` }
    case 'review':
      return { progress: t`Posting review comments…`, done: t`Review comments posted` }
  }
}

// Resolves true when gh succeeded; a failure shows gh's own message.
export const runPrAction = async (pr: PrRef, action: PrAction, root: string | null) => {
  const text = actionText(action)
  const id = toast.loading(text.progress)
  try {
    await ipc.prAction(pr.repo, pr.number, action, root)
    toast.success(text.done, { id })
    return true
  } catch (error) {
    const { number } = pr
    toast.error(t`gh could not finish this on #${number}`, { id, description: errorText(error) })
    return false
  }
}

export const failedRunIds = (checks: ReadonlyArray<PrCheck>) => [
  ...new Set(checks.flatMap((check) => (check.state === 'failed' && check.runId !== null ? [check.runId] : [])))
]

export const repoName = (repo: string) => repo.split('/').at(-1) ?? repo
