import type { ChatItem, Project, ProjectId, SubThread, Thread } from '@/features/workspace/types'
import type { RemoteKey, RemotePath } from './types'

// Joins an environment id and a remote thread or project id; neither a UUID nor the remote's own ids contain it.
const REMOTE_ID_SEPARATOR = '~'

export const remoteKey = (environmentId: string, id: string) => `${environmentId}${REMOTE_ID_SEPARATOR}${id}`

export const parseRemoteKey = (key: string): RemoteKey | null => {
  const at = key.indexOf(REMOTE_ID_SEPARATOR)
  if (at <= 0 || at === key.length - 1) return null
  return { environmentId: key.slice(0, at), id: key.slice(at + 1) }
}

const REMOTE_ROOT_SCHEME = 'moodenv://'

const FOLDER_KEY_HEX = 24

// A schedule run's mirror is named after its folder, never a project id, so it never shares a project's mirror.
export const folderMirrorKey = async (path: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `folder-${hex.slice(0, FOLDER_KEY_HEX)}`
}

export const scratchMirrorKey = (threadId: string) => `scratch-${threadId}`

// A remote project's folder as this window names it: tree, editor and terminal paths start with it.
export const remoteRoot = (environmentId: string, projectId: string | null) =>
  projectId === null ? `${REMOTE_ROOT_SCHEME}${environmentId}` : `${REMOTE_ROOT_SCHEME}${environmentId}/${projectId}`

export const isRemotePath = (path: string) => path.startsWith(REMOTE_ROOT_SCHEME)

export const parseRemotePath = (path: string): RemotePath | null => {
  if (!isRemotePath(path)) return null
  const [environmentId = '', projectId, ...parts] = path.slice(REMOTE_ROOT_SCHEME.length).split('/')
  if (environmentId === '') return null
  return {
    environmentId,
    projectId: projectId === undefined || projectId === '' ? null : projectId,
    relative: parts.filter(Boolean).join('/')
  }
}

// `hiddenAt` is this Mac's own choice; what the other computer hides in its sidebar stays its own.
export const toLocalProject = (environmentId: string, remote: Project, hiddenAt?: number): Project => ({
  ...remote,
  hiddenAt,
  id: remoteKey(environmentId, remote.id) as ProjectId,
  path: remoteRoot(environmentId, remote.id),
  remotePath: remote.path,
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

// A shadow thread's items as the local thread shows them: ids prefixed, the remote's copy of the prompt dropped
// (the local one is already shown) and items from earlier turns left out.
export const shadowItems = (
  environmentId: string,
  items: ReadonlyArray<ChatItem>,
  baseline: ReadonlySet<string>
): Array<ChatItem> =>
  items
    .filter((item) => item.kind !== 'user' && !baseline.has(item.id))
    .map((item) =>
      item.kind === 'subThread'
        ? { ...item, id: remoteKey(environmentId, item.id), subThreadId: remoteKey(environmentId, item.subThreadId) }
        : { ...item, id: remoteKey(environmentId, item.id) }
    )

export const shadowSubThreads = (
  environmentId: string,
  subThreads: ReadonlyArray<SubThread>,
  existing: ReadonlyArray<SubThread>
): Array<SubThread> => {
  const mapped = subThreads.map((sub) => {
    const id = remoteKey(environmentId, sub.id)
    const known = existing.find((candidate) => candidate.id === id)
    return { ...sub, id, items: known?.items ?? shadowItems(environmentId, sub.items, new Set()) }
  })
  const ids = new Set(mapped.map((sub) => sub.id))
  return [...existing.filter((sub) => !ids.has(sub.id)), ...mapped]
}

// The remote's clock may differ from this Mac's, so the end is a change of `lastTurnEndedAt`, not a comparison.
export const isShadowTurnOver = (head: Pick<Thread, 'turnStartedAt' | 'lastTurnEndedAt'>, endedBefore: number | null) =>
  head.turnStartedAt === null && head.lastTurnEndedAt !== null && head.lastTurnEndedAt !== endedBefore
