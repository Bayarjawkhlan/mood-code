import type { TurnTotals } from '@/lib/ipc'
import { ipc } from '@/lib/ipc'
import { RECORDING_WAIT_MS } from './constants'

type Recording = { done: Promise<void>; isLate: boolean }

const recordings = new Map<string, Recording>()

export const recordTurnEnd = (
  root: string,
  threadId: string,
  turn: number,
  onRecorded: (changes: TurnTotals) => void
) => {
  const recording: Recording = { done: Promise.resolve(), isLate: false }
  recordings.set(threadId, recording)
  recording.done = ipc
    .snapshotTakeEnd(root, threadId, turn)
    .then((changes) => {
      // The next turn is writing files by then, so what a late recording found is not this turn's alone.
      if (changes !== null && !recording.isLate) onRecorded(changes)
    })
    .catch((error: unknown) => console.error('Could not record what the turn changed', error))
    .finally(() => {
      if (recordings.get(threadId) === recording) recordings.delete(threadId)
    })
}

export const recordingSettled = async (threadId: string) => {
  const recording = recordings.get(threadId)
  if (!recording) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      recording.isLate = true
      resolve()
    }, RECORDING_WAIT_MS)
  })
  await Promise.race([recording.done, limit])
  clearTimeout(timer)
}

export const pruneSnapshots = async (root: string, threadId: string) => {
  // A recording that ends after the prune would leave its ref behind.
  await recordingSettled(threadId)
  await ipc.snapshotsPrune(root, threadId).catch(() => undefined)
}
