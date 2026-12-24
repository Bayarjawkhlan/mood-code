import type { RingState } from '@/components/status-ring'
import { nestSubThreads } from '@/features/orchestration/views'
import type { ThreadGrouping } from '@/features/settings/types'
import type { MadeWorktree, Project, Thread } from '@/features/workspace/types'
import { isMade } from '@/features/worktrees/targets'

export type ThreadRow = { thread: Thread; depth: number }

// `worktree` null is the project's own folder.
export type BranchNode = {
  kind: 'branch'
  key: string
  worktree: MadeWorktree | null
  rows: Array<ThreadRow>
}

export type RailNode = ({ kind: 'thread' } & ThreadRow) | BranchNode

export const HOME = ''

// `<project key>/<worktree folder>`; nothing after the slash is the project's own folder.
export const branchKey = (groupKey: string, path: string | null) => `${groupKey}/${path ?? HOME}`

// Null when the thread shares its folder with no row: no checkout yet or anymore, another machine, or its own folder.
export const checkoutOf = (thread: Thread, project: Project, worktrees: ReadonlyMap<string, MadeWorktree>) => {
  if (thread.runsOn !== undefined) return null
  if (thread.cwd !== undefined) {
    if (thread.cwd === project.path) return HOME
    return worktrees.has(thread.cwd) ? thread.cwd : null
  }
  if (thread.worktree) {
    const { path, unused } = thread.worktree
    return unused && path !== null && !worktrees.has(path) ? null : path
  }
  return thread.removedWorktree ? null : HOME
}

export const madeWorktrees = (threads: ReadonlyArray<Thread>) => {
  const byPath = new Map<string, MadeWorktree>()
  for (const { worktree } of threads) {
    if (isMade(worktree) && !worktree.unused && !byPath.has(worktree.path)) byPath.set(worktree.path, worktree)
  }
  return byPath
}

const treesOf = (threads: ReadonlyArray<Thread>) => {
  const trees: Array<Array<ThreadRow>> = []
  for (const row of nestSubThreads(threads)) {
    if (row.depth === 0) trees.push([row])
    else trees.at(-1)?.push(row)
  }
  return trees
}

// `threads` come in list order. A tree of sub-threads goes where its top thread's checkout is.
export const railNodes = (
  threads: ReadonlyArray<Thread>,
  project: Project | null,
  groupKey: string,
  grouping: ThreadGrouping
): Array<RailNode> => {
  const trees = treesOf(threads)
  const plain = (tree: Array<ThreadRow>) => tree.map((row): RailNode => ({ kind: 'thread', ...row }))
  if (project === null || grouping === 'never') return trees.flatMap(plain)

  const worktrees = madeWorktrees(threads)
  const rank = new Map(threads.map((thread, index) => [thread.id, index]))
  const rankOf = (row: ThreadRow) => rank.get(row.thread.id) ?? 0
  const checkouts = trees.map((tree) => (tree[0] ? checkoutOf(tree[0].thread, project, worktrees) : null))
  const sharers = new Map<string, number>()
  trees.forEach((tree, index) => {
    const checkout = checkouts[index] ?? null
    if (checkout === null) return
    const count = tree.filter((row) => checkoutOf(row.thread, project, worktrees) === checkout).length
    sharers.set(checkout, (sharers.get(checkout) ?? 0) + count)
  })

  const placed: Array<{ rank: number; nodes: Array<RailNode> }> = []
  const branches = new Map<string, { rank: number; node: BranchNode }>()
  trees.forEach((tree, index) => {
    const [top] = tree
    if (!top) return
    const checkout = checkouts[index] ?? null
    if (checkout === null || (grouping === 'shared' && (sharers.get(checkout) ?? 0) < 2)) {
      placed.push({ rank: rankOf(top), nodes: plain(tree) })
      return
    }
    const newest = Math.min(...tree.map(rankOf))
    const branch = branches.get(checkout)
    if (branch) {
      branch.node.rows.push(...tree)
      branch.rank = Math.min(branch.rank, newest)
      return
    }
    const node: BranchNode = {
      kind: 'branch',
      key: branchKey(groupKey, checkout),
      worktree: worktrees.get(checkout) ?? null,
      rows: [...tree]
    }
    branches.set(checkout, { rank: newest, node })
  })
  for (const branch of branches.values()) placed.push({ rank: branch.rank, nodes: [branch.node] })
  return placed.sort((a, b) => a.rank - b.rank).flatMap((entry) => entry.nodes)
}

export const summaryRing = (threads: ReadonlyArray<Thread>, needsYou: (threadId: string) => boolean): RingState => {
  if (threads.some((thread) => needsYou(thread.id))) return 'needsYou'
  if (threads.some((thread) => thread.turnStartedAt !== null)) return 'working'
  return threads.some((thread) => thread.unread) ? 'doneUnread' : 'idle'
}
