import { useGit } from '@/features/git/store'
import { busyFolders, onTerminalActivity } from '@/features/terminal/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { isDone, isInside, isSettledTarget, targetOf, unusedTargets } from './targets'
import { readUsage, removeIdleUnusedWorktrees, removeUnusedWorktree, unusedDueAt } from './utils'

const waiting = new Set<string>()
let reading = Promise.resolve()

// One after another: each is a `git status`, and the owner may have many worktrees.
export const checkUsage = (target: string) => {
  if (!waiting.has(target)) {
    waiting.add(target)
    reading = reading.then(() => {
      waiting.delete(target)
      return readUsage(target)
    })
  }
  return reading
}

const checkHidden = (folder: string) => {
  const target = unusedTargets(useWorkspace.getState().threads).find((candidate) => isInside(folder, candidate))
  if (target !== undefined) void checkUsage(target)
}

// The first edit of a turn makes a hidden worktree show up while the turn still runs.
export const noticeEdit = (threadId: string) => {
  const { threads } = useWorkspace.getState()
  const thread = threads.find((candidate) => candidate.id === threadId)
  const target = thread ? targetOf(threads, thread) : null
  if (target !== null) checkHidden(target)
}

let timer: ReturnType<typeof setTimeout> | undefined

// One that is due but still needed waits for the hourly cleanup, so this never runs in a circle.
const planRemoval = () => {
  clearTimeout(timer)
  const now = Date.now()
  const due = unusedTargets(useWorkspace.getState().threads)
    .map(unusedDueAt)
    .filter((at) => at > now)
  if (due.length === 0) return
  timer = setTimeout(
    () => void removeIdleUnusedWorktrees({ checksAll: false }).then(planRemoval),
    Math.min(...due) - now
  )
}

const handleThread = (threads: ReadonlyArray<Thread>, thread: Thread, before: Thread) => {
  const hasEnded = before.turnStartedAt !== null && thread.turnStartedAt === null
  const isNowDone = !isDone(before) && isDone(thread)
  if (!hasEnded && !isNowDone) return
  const target = targetOf(threads, thread)
  if (target === null) return
  if (hasEnded) void checkUsage(target).then(planRemoval)
  if (isNowDone)
    void reading.then(() =>
      removeUnusedWorktree(target, () => isSettledTarget(useWorkspace.getState().threads, target))
    )
}

// A command typed in a terminal can change files or commit, which no turn end tells about.
const watchHiddenTerminals = () => {
  let busy: Array<string> = []
  return onTerminalActivity(() => {
    const folders = busyFolders()
    const isBusy = (target: string) => folders.some((folder) => isInside(folder, target))
    for (const target of busy) if (!isBusy(target)) checkHidden(target)
    busy = unusedTargets(useWorkspace.getState().threads).filter(isBusy)
  })
}

export const watchUnusedWorktrees = () => {
  planRemoval()
  const stops = [
    useWorkspace.subscribe(({ threads }, { threads: previous }) => {
      if (threads === previous) return
      threads.forEach((thread, index) => {
        const same = previous[index]
        if (same === thread) return
        const before = same?.id === thread.id ? same : previous.find(({ id }) => id === thread.id)
        if (before) handleThread(threads, thread, before)
      })
    }),
    useGit.subscribe(({ root, status, busy }, previous) => {
      const showsChanges = status !== previous.status && status !== null && status.files.length > 0
      const mayHaveCommitted = busy === null && previous.busy !== null
      if (root !== null && (showsChanges || mayHaveCommitted)) checkHidden(root)
    }),
    watchHiddenTerminals()
  ]
  return () => {
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}
