import type { ResultFor } from '@mood-code/protocol'

// A multiple of three, so the base64 of one piece ends without padding. Under MAX_FILE_PIECE_BYTES.
export const PIECE_BYTES = 255 * 1024

type Piece = Pick<ResultFor<'filePiece'>, 'size' | 'modifiedMs' | 'data'>

type Copy = {
  size: number
  modifiedMs: number
  ask: (offset: number, maxBytes: number) => Promise<Piece>
  write: (base64: string) => Promise<void>
  onProgress: (bytes: number) => void
  isCancelled: () => boolean
}

// `changed`: someone wrote to the file meanwhile, so the pieces are not of one version and the copy starts again.
export async function copyPieces({ size, modifiedMs, ask, write, onProgress, isCancelled }: Copy) {
  for (let offset = 0; offset < size; offset += PIECE_BYTES) {
    // One at a time: on a weak connection several together would take longer than one request may.
    const piece = await ask(offset, PIECE_BYTES)
    if (isCancelled()) return 'cancelled'
    if (piece.size !== size || piece.modifiedMs !== modifiedMs) return 'changed'
    await write(piece.data)
    onProgress(Math.min(size, offset + PIECE_BYTES))
  }
  return 'done'
}
