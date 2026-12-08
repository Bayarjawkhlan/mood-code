import type { ChatItem, Project, ProjectId, Thread } from '@/features/workspace/types'
import type { RemoteKey } from './types'

// Joins an environment id and a remote thread or project id; neither a UUID nor the remote's own ids contain it.
const REMOTE_ID_SEPARATOR = '~'

export const remoteKey = (environmentId: string, id: string) => `${environmentId}${REMOTE_ID_SEPARATOR}${id}`

export const parseRemoteKey = (key: string): RemoteKey | null => {
  const at = key.indexOf(REMOTE_ID_SEPARATOR)
  if (at <= 0 || at === key.length - 1) return null
  return { environmentId: key.slice(0, at), id: key.slice(at + 1) }
}

export const toLocalProject = (environmentId: string, remote: Project): Project => ({
  ...remote,
  id: remoteKey(environmentId, remote.id) as ProjectId,
  // Icons are read from the local disk, so a remote project shows its initials.
  image: null,
  imageCheckedAt: Date.now(),
  scripts: [],
  environmentId
})

// A remote thread's folders are on the other machine: no scratch or fixed folder, no local schedule link.
export const toLocalThread = (environmentId: string, remote: Thread): Thread => {
  const { cwd: _cwd, schedule: _schedule, ...rest } = remote
  return {
    ...rest,
    id: remoteKey(environmentId, remote.id),
    projectId: remote.projectId === null ? null : (remoteKey(environmentId, remote.projectId) as ProjectId),
    scratchPath: null,
    environmentId
  }
}

// A head has no transcript; the items already loaded stay until a watch or a fetch replaces them.
export const mergeHead = (head: Thread, existing: Thread | undefined): Thread => ({
  ...head,
  items: existing?.items ?? [],
  subThreads: head.subThreads.map((sub) => ({
    ...sub,
    items: existing?.subThreads.find((candidate) => candidate.id === sub.id)?.items ?? []
  }))
})

export const applyItemChange = (
  current: ReadonlyArray<ChatItem>,
  upserts: ReadonlyArray<ChatItem>,
  removed: ReadonlyArray<string>
): Array<ChatItem> => {
  const gone = new Set(removed)
  const next = current.filter((item) => !gone.has(item.id))
  const index = new Map(next.map((item, at) => [item.id, at]))
  for (const item of upserts) {
    const at = index.get(item.id)
    if (at === undefined) {
      index.set(item.id, next.length)
      next.push(item)
    } else {
      next[at] = item
    }
  }
  return next
}
