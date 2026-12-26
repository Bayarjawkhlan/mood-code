import type { ChangeScope, ChangesView } from '@mood-code/protocol'
import type { ChatItem, UserItem } from '@/features/workspace/types'
import type { SnapshotDiff, SnapshotPoint } from '@/lib/ipc'

// `key` names an answer that can no longer change; null compares with the folder as it is now.
export type Span = { from: SnapshotPoint; to: SnapshotPoint; key: string | null }

type NoSpan = { problem: 'noRepo' | 'noSnapshot' }

const NOW: SnapshotPoint = { type: 'now' }

type Snapshotted = UserItem & { fileSnapshot: { kind: 'turn'; turn: number } }

const isSnapshotted = (item: ChatItem): item is Snapshotted => item.kind === 'user' && item.fileSnapshot.kind === 'turn'

// A finished turn is measured by its own end. One without it (the app was closed, or it ran before ends were kept) is
// measured by the next turn's start. The refs of rewound turns stay behind, so only prompts in the chat count.
export const spanOf = (items: ReadonlyArray<ChatItem>, scope: ChangeScope): Span | NoSpan => {
  if (scope.type === 'uncommitted') return { from: { type: 'head' }, to: NOW, key: null }
  const prompts = items.filter(isSnapshotted)
  const missing: NoSpan = {
    problem: items.some((item) => item.kind === 'user' && item.fileSnapshot.kind === 'notGitRepo')
      ? 'noRepo'
      : 'noSnapshot'
  }
  if (scope.type === 'thread') {
    const [first] = prompts
    return first ? { from: { type: 'turn', turn: first.fileSnapshot.turn }, to: NOW, key: null } : missing
  }
  const at = prompts.findLastIndex((item) => item.fileSnapshot.turn === scope.turn)
  const prompt = prompts[at]
  if (!prompt) return missing
  const from: SnapshotPoint = { type: 'turn', turn: scope.turn }
  if (prompt.changes) {
    // With the card's own numbers in it, a kept list is never shown under a card that says something else.
    const { files, added, removed } = prompt.changes
    return { from, to: { type: 'end', turn: scope.turn }, key: `${prompt.id}:end:${files}:${added}:${removed}` }
  }
  const next = prompts[at + 1]
  return next
    ? { from, to: { type: 'turn', turn: next.fileSnapshot.turn }, key: `${prompt.id}:${next.id}` }
    : { from, to: NOW, key: null }
}

export const toChangesView = (diff: SnapshotDiff, live: boolean): ChangesView => ({
  files: diff.files.map(({ path, oldPath, change, added, removed }) => ({
    path,
    ...(oldPath !== null && { oldPath }),
    change,
    added,
    removed,
    binary: added === null
  })),
  total: diff.total,
  added: diff.added,
  removed: diff.removed,
  omitted: diff.total - diff.files.length,
  tooLarge: diff.tooLarge,
  live
})
