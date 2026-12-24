import type { ChatItem, FileSnapshot } from '@/features/workspace/types'
import type { SnapshotRef } from '@/lib/ipc'

export const snapshotRefOf = (snapshot: FileSnapshot): SnapshotRef | null => {
  switch (snapshot.kind) {
    case 'turn':
      return { type: 'turn', turn: snapshot.turn }
    case 'taken':
      return { type: 'checkpoint', turnId: snapshot.turnId }
    case 'notGitRepo':
    case 'none':
      return null
  }
}

// For a thread that moves to another folder. A snapshot restored there would delete every file it does not have.
export const withoutFileSnapshots = (items: ReadonlyArray<ChatItem>): Array<ChatItem> =>
  items.map((item) =>
    item.kind === 'user' && item.fileSnapshot.kind !== 'notGitRepo' ? { ...item, fileSnapshot: { kind: 'none' } } : item
  )

// Turn N is the Nth prompt from the thread's start, so after a rewind the next prompt takes over the rewound number.
export const snapshotTurnOf = (items: ReadonlyArray<ChatItem>, userItemId: string) => {
  let turn = 0
  for (const item of items) {
    if (item.id === userItemId) return turn
    if (item.kind === 'user') turn += 1
  }
  return turn
}

export const firstPromptOf = (items: ReadonlyArray<ChatItem>) => items.find((item) => item.kind === 'user') ?? null
