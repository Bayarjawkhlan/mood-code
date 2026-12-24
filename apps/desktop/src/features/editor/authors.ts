import { parseRemotePath } from '@/features/environments/mirror'
import type { ChatItem, Thread } from '@/features/workspace/types'
import type { ChangeAuthor } from './types'

// A turn's last write can reach the watcher a moment after the turn ended.
const JUST_ENDED_MS = 10_000

const isTouching = (item: ChatItem, isPath: (path: string) => boolean) =>
  item.kind === 'tool' && !item.isError && (item.edits ?? []).some((edit) => isPath(edit.path))

const lastTurnOf = (items: ReadonlyArray<ChatItem>) =>
  items.slice(items.findLastIndex((item) => item.kind === 'user') + 1)

// Only a thread whose current turn edited this very file: anything less certain names nobody.
export const authorOf = (threads: ReadonlyArray<Thread>, path: string, now: number): ChangeAuthor | null => {
  const remote = parseRemotePath(path)
  const author = threads
    .filter((thread) => thread.turnStartedAt !== null || now - (thread.lastTurnEndedAt ?? 0) < JUST_ENDED_MS)
    .filter((thread) => thread.environmentId === remote?.environmentId)
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
    .find((thread) => {
      const isPath = (edited: string) =>
        remote ? edited === remote.relative || edited.endsWith(`/${remote.relative}`) : edited === path
      return [thread.items, ...thread.subThreads.map((sub) => sub.items)].some((items) =>
        lastTurnOf(items).some((item) => isTouching(item, isPath))
      )
    })
  return author ? { threadId: author.id, title: author.title } : null
}
