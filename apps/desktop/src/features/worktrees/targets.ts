import { listOrderAt } from '@/features/workspace/order'
import type { MadeWorktree, Thread, ThreadWorktree } from '@/features/workspace/types'

export const worktreeTarget = (worktree: ThreadWorktree) => worktree.root ?? worktree.path

export const isMade = (worktree: ThreadWorktree | undefined): worktree is MadeWorktree =>
  worktree !== undefined && worktree.path !== null

// Undefined for one that nothing was done in, which every list leaves out.
export const shownWorktree = ({ worktree }: Pick<Thread, 'worktree'>) => (worktree?.unused ? undefined : worktree)

export const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

// A sub-thread that shares its parent's worktree has no worktree of its own, only the folder as its `cwd`.
export const worksIn = (thread: Thread, target: string) => {
  if (thread.environmentId !== undefined) return false
  if (thread.cwd !== undefined) return isInside(thread.cwd, target)
  return thread.worktree !== undefined && worktreeTarget(thread.worktree) === target
}

export const threadsOn = (threads: ReadonlyArray<Thread>, target: string) =>
  threads.filter((thread) => worksIn(thread, target))

export const idleTargets = (threads: ReadonlyArray<Thread>, targets: ReadonlyArray<string>) =>
  targets.filter((target) => !threads.some((thread) => thread.turnStartedAt !== null && worksIn(thread, target)))

// The worktree a thread works in, its own or one it shares by folder.
export const targetOf = (threads: ReadonlyArray<Thread>, thread: Thread) => {
  if (thread.environmentId !== undefined) return null
  if (thread.cwd === undefined) return thread.worktree ? worktreeTarget(thread.worktree) : null
  const { cwd } = thread
  const owner = threads.find(({ worktree }) => {
    const target = worktree ? worktreeTarget(worktree) : null
    return target !== null && isInside(cwd, target)
  })
  return owner?.worktree ? worktreeTarget(owner.worktree) : null
}

// What brings back a worktree that was removed as unused, when no thread is on it anymore.
export const removedAt = (threads: ReadonlyArray<Thread>, worktree: ThreadWorktree) => {
  const target = worktreeTarget(worktree)
  if (target === null || threadsOn(threads, target).length > 0) return undefined
  return threads.find((thread) => thread.removedWorktree?.exact?.root === target)?.removedWorktree
}

export const unusedTargets = (threads: ReadonlyArray<Thread>) => [
  ...new Set(
    threads.flatMap(({ worktree }) => {
      const target = worktree?.unused ? worktreeTarget(worktree) : null
      return target === null ? [] : [target]
    })
  )
]

// The branches no picker offers, because their worktree is not shown either.
export const hiddenBranches = (threads: ReadonlyArray<Thread>) =>
  new Set(threads.flatMap(({ worktree }) => (worktree?.unused ? [worktree.branch] : [])))

// The other thread at work in this thread's worktree; null when it has none to share.
export const runningSharer = (threads: ReadonlyArray<Thread>, thread: Thread, folder: string | null) => {
  const own = thread.worktree ? worktreeTarget(thread.worktree) : null
  const target =
    own ??
    threads
      .map(({ worktree }) => (worktree ? worktreeTarget(worktree) : null))
      .find((candidate) => candidate !== null && folder !== null && isInside(folder, candidate)) ??
    null
  if (target === null) return null
  return (
    threads.find((other) => other.id !== thread.id && other.turnStartedAt !== null && worksIn(other, target)) ?? null
  )
}

export const isDone = (thread: Thread) => thread.settledAt !== null || thread.archivedAt !== null

// Every thread on the worktree is settled or archived, and none is running.
export const isSettledTarget = (threads: ReadonlyArray<Thread>, target: string) => {
  const sharers = threadsOn(threads, target)
  return sharers.length > 0 && sharers.every((thread) => isDone(thread) && thread.turnStartedAt === null)
}

// When the last thread on the worktree was settled; null while one is open, when all were archived, or when the last
// one is a sub-thread that closed by itself, which must never cost anybody a worktree.
export const settledSince = (threads: ReadonlyArray<Thread>, target: string) => {
  if (!isSettledTarget(threads, target)) return null
  const sharers = threadsOn(threads, target)
  if (sharers.every((thread) => thread.archivedAt !== null)) return null
  const since = Math.max(...sharers.map((thread) => thread.settledAt ?? thread.archivedAt ?? 0))
  return sharers.some((thread) => thread.autoClosedAt === since && thread.settledAt === since) ? null : since
}

// The worktrees whose every thread is settled and idle. Archived threads count as settled, but a worktree with only
// archived ones is left out: archiving already offers to delete it.
export const settledTargets = (threads: ReadonlyArray<Thread>) => {
  const owners = new Map<string, Thread>()
  const open = new Set<string>()
  const settled = new Set<string>()
  const guests: Array<Thread> = []
  const count = (thread: Thread, target: string) => {
    if (!isDone(thread) || thread.turnStartedAt !== null) open.add(target)
    else if (thread.archivedAt === null) settled.add(target)
  }
  for (const thread of threads) {
    if (thread.environmentId !== undefined) continue
    if (thread.cwd !== undefined) {
      guests.push(thread)
      continue
    }
    const target = thread.worktree ? worktreeTarget(thread.worktree) : null
    if (target === null) continue
    if (!owners.has(target)) owners.set(target, thread)
    count(thread, target)
  }
  for (const guest of guests) {
    for (const target of owners.keys()) if (worksIn(guest, target)) count(guest, target)
  }
  return new Map([...owners].filter(([target]) => settled.has(target) && !open.has(target)))
}

// One entry per checkout, the most recently used first.
export const existingWorktrees = (threads: ReadonlyArray<Thread>, projectId: string): Array<MadeWorktree> => {
  const byPath = new Map<string, MadeWorktree>()
  for (const { projectId: owner, worktree } of threads.toSorted((a, b) => listOrderAt(b) - listOrderAt(a))) {
    if (owner === projectId && isMade(worktree) && !worktree.unused && !byPath.has(worktree.path))
      byPath.set(worktree.path, worktree)
  }
  return [...byPath.values()]
}
