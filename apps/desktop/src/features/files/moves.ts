import { followMovedFiles } from '@/features/editor/buffers'
import type { MovedPath } from '@/lib/ipc'
import { useFiles } from './store'

export const followMoves = (moves: ReadonlyArray<MovedPath>) => {
  const changed = moves.filter((move) => move.from !== move.to)
  if (changed.length === 0) return
  followMovedFiles(changed)
  useFiles.getState().followMoves(changed)
}
