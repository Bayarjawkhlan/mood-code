import type { DictationPiece } from '@/lib/ipc'

// Chinese, Japanese, Thai and their neighbours put no spaces between words.
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff00-\uffef]/u

export const spaceBetween = (before: string, after: string) => {
  const last = [...before.slice(-2)].at(-1)
  const first = [...after.slice(0, 2)][0]
  if (last === undefined || first === undefined || /\s/.test(last)) return ''
  return UNSPACED.test(last) || UNSPACED.test(first) ? '' : ' '
}

export type Transcript = { settled: string; open: string }

export const transcriptText = ({ settled, open }: Transcript) => `${settled}${spaceBetween(settled, open)}${open}`

export const addPiece = (transcript: Transcript, piece: Omit<DictationPiece, 'type'>): Transcript =>
  piece.revised === null
    ? { settled: transcriptText(transcript), open: piece.text }
    : { ...transcript, open: piece.revised }
