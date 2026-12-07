import type { RandomBytes } from '@mood-code/protocol/client'
import { getRandomBytes } from 'expo-crypto'

export const randomBytes: RandomBytes = (length) => getRandomBytes(length)

export function randomFraction(): number {
  const bytes = randomBytes(4)
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) / 0x1_0000_0000
}
