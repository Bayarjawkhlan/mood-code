import { CryptoDigestAlgorithm, digest } from 'expo-crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32(bytes: Uint8Array): string {
  let out = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32[(buffer >> bits) & 31]
    }
    buffer &= (1 << bits) - 1
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31]
  return out
}

// Must match the desktop's Allow dialog: the first 8 RFC 4648 base32 characters of SHA-256(device public key).
export async function keyFingerprint(publicKey: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, publicKey as Uint8Array<ArrayBuffer>))
  return base32(hash.slice(0, 5)).slice(0, 8)
}
