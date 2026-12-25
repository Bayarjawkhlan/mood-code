// What is left once `typed` is in the text. `closed` is what the editor put behind the cursor with it, such as the
// second bracket of a pair. Null when the person writes something else, or nothing is left.
export const restOf = (text: string, typed: string, closed = '') => {
  if (!text.startsWith(typed)) return null
  const rest = text.slice(typed.length)
  if (!rest.endsWith(closed)) return null
  return rest.slice(0, rest.length - closed.length) || null
}

const NEXT_WORD = /^\s*(?:[\p{L}\p{M}\p{N}_$]+|[^\s\p{L}\p{M}\p{N}_$]+)/u

export const nextWord = (text: string) => NEXT_WORD.exec(text)?.[0] ?? text

const isPairAt = (text: string, at: number) => /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text.slice(at - 1, at + 1))

// Whole lines where there are any: half of `password: "…"` no longer looks like a secret.
export const endOf = (text: string, max: number) => {
  if (text.length <= max) return text
  const from = text.length - max
  const line = text.indexOf('\n', from - 1) + 1
  if (line > 0) return text.slice(line)
  return text.slice(isPairAt(text, from) ? from + 1 : from)
}

export const startOf = (text: string, max: number) => {
  if (text.length <= max) return text
  const line = text.lastIndexOf('\n', max)
  if (line >= 0) return text.slice(0, line)
  return text.slice(0, isPairAt(text, max) ? max - 1 : max)
}
