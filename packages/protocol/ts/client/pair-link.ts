import { fromBase64Url, toBase64Url, utf8Decode, utf8Encode } from './encoding.ts'

export const PAIR_LINK_PREFIX = 'moodcode://pair#'

// The wire shape the desktop writes (`remote/pairing.rs`): keys are short to keep the QR small, `x` is in ms.
export type PairLinkData = {
  v: number
  n: string
  a: Array<string>
  p: number
  k: string
  t: string
  s: string
  x: number
}

export function encodePairLink(data: PairLinkData): string {
  return PAIR_LINK_PREFIX + toBase64Url(utf8Encode(JSON.stringify(data)))
}

export function decodePairLink(link: string): PairLinkData | null {
  const text = link.trim()
  if (!text.startsWith(PAIR_LINK_PREFIX)) return null
  try {
    const raw: unknown = JSON.parse(utf8Decode(fromBase64Url(text.slice(PAIR_LINK_PREFIX.length))))
    if (typeof raw !== 'object' || raw === null) return null
    const data = raw as Record<string, unknown>
    const strings = Array.isArray(data.a) && data.a.every((address) => typeof address === 'string')
    const ok =
      typeof data.v === 'number' &&
      typeof data.n === 'string' &&
      strings &&
      typeof data.p === 'number' &&
      typeof data.k === 'string' &&
      typeof data.t === 'string' &&
      typeof data.s === 'string' &&
      typeof data.x === 'number'
    return ok ? (data as PairLinkData) : null
  } catch {
    return null
  }
}
