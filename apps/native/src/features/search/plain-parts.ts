import type { MarkedPart } from '@/features/search/mark-words'

// Each names the signs around a text, or in front of it, that only say how it looks.
const SIGNS: readonly RegExp[] = [
  /(?<!\w)(\*\*|__|~~)(?=\S)/g,
  /(?<=\S)(\*\*|__|~~)(?!\w)/g,
  /(?<![\w*])\*(?=[^\s*])/g,
  /(?<=[^\s*])\*(?![\w*])/g,
  /(?<!\w)_(?=[^\s_])/g,
  /(?<=[^\s_])_(?!\w)/g,
  /`+/g,
  /^ {0,3}#{1,6} +/gm,
  /^ {0,3}> ?/gm,
  /!?\[(?=[^\]\n]*\]\([^)\s]*[/.#:])/g,
  /(?<=\[[^\]\n]*)\]\([^)\s]*[/.#:][^)\s]*\)/g
]

function signsIn(text: string) {
  const signs = new Set<number>()
  for (const pattern of SIGNS)
    for (const { index, 0: found } of text.matchAll(pattern))
      for (let at = index; at < index + found.length; at++) signs.add(at)
  return signs
}

// The three are looked at as one text, since a pair of signs can stand around the match. The match itself stays whole:
// it is what was searched for.
export function plainParts(before: string, match: string, after: string): MarkedPart[] {
  const text = before + match + after
  const signs = signsIn(text)
  const matchEnd = before.length + match.length
  const plain = (from: number, to: number) =>
    [...Array(to - from).keys()].map((at) => (signs.has(from + at) ? '' : text.charAt(from + at))).join('')
  const parts: MarkedPart[] = [
    { text: plain(0, before.length) },
    { text: match, isMatch: true },
    { text: plain(matchEnd, text.length) }
  ]
  return parts.filter((part) => part.text !== '')
}
