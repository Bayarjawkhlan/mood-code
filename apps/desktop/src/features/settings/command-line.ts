// Only quotes and `\` are handled: variables, globs and other shell syntax stay literal.
export const splitCommand = (line: string): Array<string> | null => {
  const words: Array<string> = []
  let word = ''
  let hasWord = false
  let quote: '"' | "'" | null = null
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index)
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && index + 1 < line.length) {
        index += 1
        word += line.charAt(index)
      } else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      hasWord = true
    } else if (char === '\\' && index + 1 < line.length) {
      index += 1
      word += line.charAt(index)
      hasWord = true
    } else if (/\s/.test(char)) {
      if (hasWord) words.push(word)
      word = ''
      hasWord = false
    } else {
      word += char
      hasWord = true
    }
  }
  if (quote) return null
  if (hasWord) words.push(word)
  return words
}

const NEEDS_QUOTES = /[\s"'\\$`]/

export const joinCommand = (words: ReadonlyArray<string>) =>
  words.map((word) => (word === '' || NEEDS_QUOTES.test(word) ? `'${word.replaceAll("'", "'\\''")}'` : word)).join(' ')

export const parseEnvLines = (
  text: string
): { ok: true; vars: Array<{ name: string; value: string }> } | { ok: false; line: string } => {
  const vars: Array<{ name: string; value: string }> = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (!match?.[1]) return { ok: false, line }
    vars.push({ name: match[1], value: (match[2] ?? '').replace(/^(["'])(.*)\1$/, '$2') })
  }
  return { ok: true, vars }
}
