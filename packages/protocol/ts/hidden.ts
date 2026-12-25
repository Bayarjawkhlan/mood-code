// Characters that show as nothing or change the direction of what follows. Rust's `is_hidden` refuses the same ones
// in names.
const RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff]
]

// A cheap first look: nearly every text has none, and a long one is not taken apart for nothing.
const MAY_HIDE = new RegExp(
  `[${RANGES.map(([from, to]) => `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`).join('')}]`,
  'u'
)

const ZWJ = 0x200d
const EMOJI_STYLE = 0xfe0f

const isPictograph = (char: string | undefined) => char !== undefined && /\p{Extended_Pictographic}/u.test(char)

const isHidden = (chars: ReadonlyArray<string>, index: number) => {
  const code = chars[index]?.codePointAt(0) ?? 0
  if (!RANGES.some(([from, to]) => code >= from && code <= to)) return false
  // One of these between emoji is how an emoji is written; anywhere else it carries something.
  if (code === EMOJI_STYLE) return !isPictograph(chars[index - 1]) && !/[0-9#*]/.test(chars[index - 1] ?? '')
  if (code === ZWJ) {
    const before = chars[index - 1]?.codePointAt(0) === EMOJI_STYLE ? chars[index - 2] : chars[index - 1]
    return !isPictograph(before) || !isPictograph(chars[index + 1])
  }
  // The \r of a Windows line break is not hidden; a lone one is.
  return !(code === 0x0d && chars[index + 1] === '\n')
}

type Run = { text: string; isHidden: boolean }

const codeOf = (char: string) => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`

// Hidden characters come out as their code points, so a review shows that they are there.
export const hiddenRuns = (text: string): Array<Run> => {
  if (!MAY_HIDE.test(text)) return text === '' ? [] : [{ text, isHidden: false }]
  const chars = [...text]
  const runs: Array<Run> = []
  let plain = ''
  chars.forEach((char, index) => {
    if (!isHidden(chars, index)) {
      plain += char
      return
    }
    if (plain !== '') runs.push({ text: plain, isHidden: false })
    plain = ''
    runs.push({ text: codeOf(char), isHidden: true })
  })
  if (plain !== '') runs.push({ text: plain, isHidden: false })
  return runs
}

// For places that take plain text only, like a native alert.
export const withHiddenNamed = (text: string) =>
  hiddenRuns(text)
    .map((run) => (run.isHidden ? `[${run.text}]` : run.text))
    .join('')

export const countHidden = (texts: ReadonlyArray<string>) =>
  texts.reduce((sum, text) => sum + hiddenRuns(text).filter((run) => run.isHidden).length, 0)

export const withoutHidden = (text: string) => {
  const chars = [...text]
  return chars.filter((_char, index) => !isHidden(chars, index)).join('')
}
