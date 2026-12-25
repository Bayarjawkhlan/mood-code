import type { ChangesView, CommandOf, Outcome } from '@mood-code/protocol'
import { threadRootIn } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import { spanOf, toChangesView } from './changes-views'
import { MAX_CHANGED_FILES, MAX_KEPT_CHANGES } from './constants'
import { errorText, failure, localThread, noThread, ok } from './lookup'

const kept = new Map<string, ChangesView>()

const keep = (key: string, changes: ChangesView) => {
  kept.set(key, changes)
  for (const oldest of kept.keys()) {
    if (kept.size <= MAX_KEPT_CHANGES) return
    kept.delete(oldest)
  }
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
  try {
    if (command.type === 'getChangePatch') {
      const patch = await ipc.snapshotPatch(root, thread.id, from, to, command.path)
      if (patch === null) return failure('notFound', `${command.path} has no changes here.`)
      return ok({ type: 'getChangePatch', path: command.path, ...patch })
    }
    const known = key === null ? undefined : kept.get(key)
    const changes =
      known ?? toChangesView(await ipc.snapshotDiff(root, thread.id, from, to, MAX_CHANGED_FILES), key === null)
    if (key !== null) keep(key, changes)
    return ok({ type: 'getChanges', changes })
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}
