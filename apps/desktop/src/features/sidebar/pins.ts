import { parseRemoteKey } from '@/features/environments/mirror'
import type { MadeWorktree } from '@/features/workspace/types'
import { isRecord, numberOr, parseList } from '@/lib/parse'
import { branchKey } from './tree'

// `worktree` null is the project's own folder. The worktree is kept whole, as its last thread may be gone.
export type WorktreePin = { projectId: string; worktree: MadeWorktree | null; pinnedAt: number }

// The owner's own order and when it was made: whatever was pinned after that goes on top.
export type PinOrder = { keys: ReadonlyArray<string>; at: number }

export const NO_PIN_ORDER: PinOrder = { keys: [], at: 0 }

export const threadPinKey = (threadId: string) => `thread:${threadId}`

export const worktreePinKey = (projectId: string, path: string | null) => `worktree:${branchKey(projectId, path)}`

export const keyOfPin = ({ projectId, worktree }: Pick<WorktreePin, 'projectId' | 'worktree'>) =>
  worktreePinKey(projectId, worktree?.path ?? null)

export const orderPins = <T extends { key: string; pinnedAt: number }>(
  pins: ReadonlyArray<T>,
  order: PinOrder
): Array<T> => {
  const places = new Map(order.keys.map((key, index) => [key, index]))
  const placeOf = (pin: T) => (pin.pinnedAt > order.at ? -1 : (places.get(pin.key) ?? -1))
  return pins.toSorted((a, b) => placeOf(a) - placeOf(b) || b.pinnedAt - a.pinnedAt)
}

const parseMadeWorktree = (raw: unknown): MadeWorktree | null => {
  if (!isRecord(raw) || typeof raw.base !== 'string' || typeof raw.branch !== 'string') return null
  if (typeof raw.path !== 'string' || !raw.path.startsWith('/')) return null
  return {
    base: raw.base,
    branch: raw.branch,
    path: raw.path,
    root: typeof raw.root === 'string' && raw.root.startsWith('/') ? raw.root : raw.path
  }
}

export const parseWorktreePins = (raw: unknown, projectIds: ReadonlySet<string>): Array<WorktreePin> => {
  const seen = new Set<string>()
  return parseList(raw, (entry) => {
    if (!isRecord(entry) || typeof entry.projectId !== 'string' || !projectIds.has(entry.projectId)) return null
    const worktree = parseMadeWorktree(entry.worktree)
    if (worktree === null && entry.worktree !== null) return null
    const pin = { projectId: entry.projectId, worktree, pinnedAt: numberOr(entry.pinnedAt, 0) }
    if (seen.has(keyOfPin(pin))) return null
    seen.add(keyOfPin(pin))
    return pin
  })
}

// Remote threads are not loaded yet at launch, so their places stay.
export const parsePinOrder = (
  raw: unknown,
  threadIds: ReadonlySet<string>,
  worktreePins: ReadonlyArray<WorktreePin>
): PinOrder => {
  if (!isRecord(raw)) return NO_PIN_ORDER
  const worktrees = new Set(worktreePins.map(keyOfPin))
  const isKnown = (key: string) => {
    if (!key.startsWith('thread:')) return worktrees.has(key)
    const id = key.slice('thread:'.length)
    return threadIds.has(id) || parseRemoteKey(id) !== null
  }
  const keys = parseList(raw.keys, (key) => (typeof key === 'string' && isKnown(key) ? key : null))
  return { keys: [...new Set(keys)], at: numberOr(raw.at, 0) }
}
