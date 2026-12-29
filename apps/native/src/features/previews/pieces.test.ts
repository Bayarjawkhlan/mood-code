import { expect, test } from 'vitest'

import { PIECE_BYTES, copyPieces } from './pieces'

function copy(size: number, over: Partial<Parameters<typeof copyPieces>[0]> = {}) {
  const written: string[] = []
  const progress: number[] = []
  const outcome = copyPieces({
    size,
    modifiedMs: 7,
    ask: (offset) => Promise.resolve({ size, modifiedMs: 7, data: String(offset / PIECE_BYTES) }),
    write: async (data) => {
      written.push(data)
    },
    onProgress: (bytes) => progress.push(bytes),
    isCancelled: () => false,
    ...over
  })
  return { outcome, written, progress }
}

test('writes the pieces in order and counts what has come', async () => {
  const size = PIECE_BYTES * 2 + 10
  const { outcome, written, progress } = copy(size)
  expect(await outcome).toBe('done')
  expect(written).toEqual(['0', '1', '2'])
  expect(progress).toEqual([PIECE_BYTES, PIECE_BYTES * 2, size])
})

test('asks for nothing when the file is empty', async () => {
  const { outcome, written } = copy(0)
  expect(await outcome).toBe('done')
  expect(written).toEqual([])
})

test('stops when the file changed or the person cancelled, and writes nothing more', async () => {
  const changed = copy(10, { ask: () => Promise.resolve({ size: 10, modifiedMs: 8, data: 'x' }) })
  expect(await changed.outcome).toBe('changed')
  expect(changed.written).toEqual([])

  const cancelled = copy(10, { isCancelled: () => true })
  expect(await cancelled.outcome).toBe('cancelled')
  expect(cancelled.written).toEqual([])
})
