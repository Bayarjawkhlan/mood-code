import type { ChangesView, CommandOf, Outcome } from '@mood-code/protocol'
import { threadRootIn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { SnapshotPoint } from '@/lib/ipc'
import { spanOf, toChangesView } from './changes-views'
import { MAX_CHANGED_FILES, MAX_KEPT_CHANGES } from './constants'
import { errorText, failure, localThread, noThread, ok } from './lookup'

type Trees = { from: SnapshotPoint; to: SnapshotPoint }

const kept = new Map<string, ChangesView>()
// What the last list of a thread's scope was measured from. A patch comes from the same trees, so the two agree and the
// folder is not read again for every file.
const measured = new Map<string, Trees>()

const keep = <Value>(map: Map<string, Value>, key: string, value: Value) => {
  map.delete(key)
  map.set(key, value)
  for (const oldest of map.keys()) {
    if (map.size <= MAX_KEPT_CHANGES) return
    map.delete(oldest)
  }
}

const readPatch = async (root: string, threadId: string, path: string, span: Trees, trees: Trees | undefined) => {
  if (trees) {
    try {
      return await ipc.snapshotPatch(root, threadId, trees.from, trees.to, path)
    } catch (error) {
      // No ref holds these trees, so git may have dropped them.
      console.error('Could not read a patch from the list it was picked from', error)
    }
  }
  return ipc.snapshotPatch(root, threadId, span.from, span.to, path)
}

const targetOf = (thread: Thread, command: CommandOf<'getChanges' | 'getChangePatch'>) => {
  const span = spanOf(thread.items, command.scope)
  if ('problem' in span) {
    return span.problem === 'noRepo'
      ? failure('invalidState', 'This folder is not a git repository.')
      : failure('notFound', 'There is no snapshot of that turn.')
  }
  // Without its worktree the thread's folder is the project's own, which holds none of its changes.
  if (span.to.type === 'now' && thread.removedWorktree) {
    return failure('invalidState', 'The worktree comes back when the thread gets its next prompt.')
  }
  if (span.to.type === 'now' && thread.worktree?.path === null) {
    return failure('invalidState', 'The worktree is made when the thread sends its first prompt.')
  }
  const root = threadRootIn(useWorkspace.getState().projects, thread)
  return root === null ? failure('notFound', 'This thread has no folder yet.') : { root, ...span }
}

export const handleChangesCommand = async (command: CommandOf<'getChanges' | 'getChangePatch'>): Promise<Outcome> => {
  const thread = localThread(command.threadId)
  if (!thread) return noThread(command.threadId)
  const target = targetOf(thread, command)
  if ('status' in target) return target
  const { root, from, to, key } = target
  const listKey = `${thread.id}:${JSON.stringify(command.scope)}`
  try {
    if (command.type === 'getChangePatch') {
      const patch = await readPatch(root, thread.id, command.path, { from, to }, measured.get(listKey))
      if (patch === null) return failure('notFound', `${command.path} has no changes here.`)
      return ok({ type: 'getChangePatch', path: command.path, ...patch })
    }
    const known = key === null ? undefined : kept.get(key)
    if (known) {
      measured.delete(listKey)
      return ok({ type: 'getChanges', changes: known })
    }
    const diff = await ipc.snapshotDiff(root, thread.id, from, to, MAX_CHANGED_FILES)
    keep(measured, listKey, { from: { type: 'tree', id: diff.fromTree }, to: { type: 'tree', id: diff.toTree } })
    const changes = toChangesView(diff, key === null)
    if (key !== null) keep(kept, key, changes)
    return ok({ type: 'getChanges', changes })
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}
