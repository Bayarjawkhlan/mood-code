import { cleaned, hasSentence, isPath, isPlainWords } from './plain-text'

const MAX_BLOCK_CHARS = 4000
const MAX_LINE_CHARS = 200
// An option with its Markdown, such as the address of a link.
const MAX_OPTION_SOURCE_CHARS = 1000
const MIN_OPTIONS = 2
const MAX_OPTIONS = 6

const PLAIN_TAGS = new Set(['', 'text', 'txt', 'md', 'markdown', 'prompt'])

type Found = { line: number; column: number; text: string }
type Part =
  | { kind: 'prose'; line: number; lines: Array<string> }
  | { kind: 'block'; line: number; tag: string; text: string; hasFence: boolean }

const FENCE = /^(\s*(?:(?:[-*+]|\d{1,3}[.)])\s+)?)(`{3,}|~{3,})([^`]*)$/

const withoutIndent = (line: string, width: number) => line.slice(Math.min(width, line.search(/\S|$/)))

// Null when the fences do not pair up: nothing then says which text is inside a block.
const partsOf = (reply: string): Array<Part> | null => {
  const parts: Array<Part> = []
  let prose: Array<string> = []
  let open: {
    line: number
    mark: string
    indent: number
    tag: string
    lines: Array<string>
    hasFence: boolean
  } | null = null
  const lines = reply.split(/\r?\n/)
  const endProse = (end: number) => {
    if (prose.length > 0) parts.push({ kind: 'prose', line: end - prose.length, lines: prose })
    prose = []
  }
  for (const [index, line] of lines.entries()) {
    const fence = FENCE.exec(line)
    const mark = fence?.[2] ?? ''
    const info = fence?.[3]?.trim() ?? ''
    if (open === null) {
      if (!fence) {
        // A quote is somebody else's text.
        prose.push(/^\s*>/.test(line) ? '' : line)
        continue
      }
      endProse(index)
      const tag = (info.split(/[\s{]/, 1)[0] ?? '').toLowerCase()
      open = { line: index, mark, indent: fence[1]?.length ?? 0, tag, lines: [], hasFence: false }
      continue
    }
    const isSameFence = fence !== null && mark[0] === open.mark[0] && mark.length >= open.mark.length
    if (isSameFence && info !== '') return null
    if (isSameFence) {
      const text = open.lines.join('\n')
      parts.push({ kind: 'block', line: open.line, tag: open.tag, text, hasFence: open.hasFence })
      open = null
      continue
    }
    if (fence) open.hasFence = true
    open.lines.push(withoutIndent(line, open.indent))
  }
  if (open !== null) return null
  endProse(lines.length)
  return parts
}

const blockText = (part: Extract<Part, { kind: 'block' }>): Array<Found> => {
  if (part.hasFence || !PLAIN_TAGS.has(part.tag) || part.text.length > MAX_BLOCK_CHARS) return []
  const text = cleaned(part.text)
  // One word on its own is a name or a value, not a message.
  if (!/\s/.test(text) || !isPlainWords(text)) return []
  // Without a tag it is as likely a command, and no list knows every program.
  return part.tag !== '' || hasSentence(text) ? [{ line: part.line, column: 0, text }] : []
}

const SAY =
  /(?<![\p{L}\p{N}_'’-])(?:say|reply|answer|type|send|sage?|sagen sie|antworte|antworten sie|schreibe?|schreiben sie)(?![\p{L}\p{N}_-])/giu

// "The logs say …" and "the button's type …" quote something; an instruction starts its clause or follows one of these.
const TOLD =
  /(?:^|[.!?:;,(–—-]|(?:^|\s)(?:just|simply|please|then|also|or|and|can|could|either|free to|need to|have to|want to|einfach|bitte|dann|auch|oder|und|kannst|kannst du|entweder))[\s*_]*$/iu
const TOLD_NOT = /(?:\bnot|\bnever|n['’]t|\bnicht|\bnie)\s+(?:\S+\s+)?$/iu

const FILLER =
  /(?:[ \t:,*_]{1,4}(?:with|back|me|just|either|simply|exactly|something like|mit|mir|einfach|nur|kurz|bitte|entweder|zum Beispiel))*[ \t:,*_]{0,4}/iy
const QUOTED =
  /"([^"\n]{1,200})"|“([^”"\n]{1,200})[”"]|„([^“”"\n]{1,200})[“”"]|«([^»\n]{1,200})»|»([^«\n]{1,200})«|[‘‚]([^\n]{1,200}?)[’‘](?!\p{L})|'([^\n]{1,200}?)'(?!\p{L})|`([^`\n]{1,200})`/uy
const ALTERNATIVE = /[ \t*_]{0,4}(?:,[ \t]*(?:or|oder)|,|\/|or|oder)[ \t*_]{0,4}/iy

const matchAt = (pattern: RegExp, text: string, index: number) => {
  pattern.lastIndex = index
  return pattern.exec(text)
}

const phrasesIn = (line: string): Array<{ column: number; text: string }> => {
  const found: Array<{ column: number; text: string }> = []
  for (const match of line.matchAll(SAY)) {
    const before = line.slice(Math.max(0, match.index - 40), match.index)
    if (!TOLD.test(before) || TOLD_NOT.test(before)) continue
    const afterVerb = match.index + match[0].length
    let at = afterVerb + (matchAt(FILLER, line, afterVerb)?.[0].length ?? 0)
    for (let count = 0; count < MAX_OPTIONS; count += 1) {
      const quoted = matchAt(QUOTED, line, at)
      if (!quoted) break
      const text = cleaned(quoted.slice(1).find((group) => group !== undefined) ?? '').replace(/,$/, '')
      if (isPlainWords(text) && !isPath(text)) found.push({ column: at, text })
      const next = at + quoted[0].length
      const alternative = matchAt(ALTERNATIVE, line, next)
      if (!alternative) break
      at = next + alternative[0].length
    }
  }
  return found
}

const ITEM = /^(\s*)(?:\*\*)?(?:[-*+•–]|\(?\d{1,2}[.)]|\(?[A-Za-z][.)])(?:\*\*)?\s+(\S.*)$/

const withoutMarkdown = (text: string) =>
  text
    .replace(/^\[[ xX]\]\s+/, '')
    .replace(/!?\[([^\]\n]{0,200})\]\([^)\n]{0,500}\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(?<![\p{L}\p{N}*])[*_]([^*_\n]{1,200})[*_](?![\p{L}\p{N}*])/gu, '$1')
    .replace(/\s*[([](?:recommended|empfohlen)[)\]](?=[.:]?$)/i, '')

// `python` answers "Which language?", though it is a command too.
const ONE_WORD = /^\p{L}[\p{L}\p{N}+#-]*$/u

const isBlank = (line: string | undefined) => line === undefined || line.trim() === ''

// The list at the top of these lines and what follows it. A list inside an item is left out.
const listAt = (lines: ReadonlyArray<string>) => {
  const items: Array<{ line: number; parts: Array<string>; hasList: boolean }> = []
  let base = 0
  let index = 0
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (isBlank(line)) continue
    const item = ITEM.exec(line)
    const indent = line.search(/\S/)
    const current = items.at(-1)
    if (item && (current === undefined || indent <= base + 1)) {
      if (current === undefined) base = indent
      items.push({ line: index, parts: [item[2] ?? ''], hasList: false })
      continue
    }
    if (current === undefined || (indent <= base && isBlank(lines[index - 1]))) break
    if (item) current.hasList = true
    else if (!current.hasList) current.parts.push(line.trim())
  }
  return { items, rest: lines.slice(index) }
}

const optionsOf = (items: ReturnType<typeof listAt>['items'], firstLine: number): Array<Found> => {
  if (items.length < MIN_OPTIONS || items.length > MAX_OPTIONS) return []
  const sources = items.map(({ line, parts }) => ({ line: firstLine + line, text: parts.join(' ') }))
  if (sources.some(({ text }) => text.length > MAX_OPTION_SOURCE_CHARS)) return []
  const options = sources.map(({ line, text }) => ({ line, column: 0, text: cleaned(withoutMarkdown(text)) }))
  return options.every(({ text }) => text.length <= MAX_LINE_CHARS && (ONE_WORD.test(text) || isPlainWords(text)))
    ? options
    : []
}

const QUESTION_MARK = /\?(?=$|[\s*_)\]"”“'’:])/
// "I changed these: … Should I commit?" also ends with a list and a question, and its list holds no answers.
const ASKS_TO_CHOOSE =
  /\b(?:which|prefer|choose|pick|options?|one of|either)\b|(?<!\p{L})(?:welche|lieber|bevorzug|wähl|auswähl|option|variante)/iu

const questionOptions = (lines: ReadonlyArray<string>, firstLine: number): Array<Found> => {
  const asked = lines.findLastIndex((line) => QUESTION_MARK.test(line))
  const question = lines[asked]
  if (question === undefined || ITEM.test(question)) return []
  const after = lines.slice(asked + 1)
  const list = listAt(after)
  if (list.items.length > 0) {
    // One closing paragraph, such as "I would take the first.", still leaves the question at the end.
    const closing = list.rest.join('\n').trim()
    const isAtEnd = !/\n\s*\n/.test(closing) && !closing.split('\n').some((line) => ITEM.test(line))
    return isAtEnd ? optionsOf(list.items, firstLine + asked + 1) : []
  }
  if (!after.every(isBlank) || !ASKS_TO_CHOOSE.test(question)) return []
  let start = asked
  while (start > 0) {
    const line = lines[start - 1] ?? ''
    if (!isBlank(line) && !/^\s/.test(line) && !ITEM.test(line)) break
    start -= 1
  }
  while (start < asked && !ITEM.test(lines[start] ?? '')) start += 1
  const before = listAt(lines.slice(start, asked))
  return before.rest.every(isBlank) ? optionsOf(before.items, firstLine + start) : []
}

// The texts in a reply that are there to be sent back, in the order they stand in it.
export const textsInReply = (reply: string): Array<string> => {
  const parts = partsOf(reply)
  if (parts === null) return []
  const last = parts.at(-1)
  const found: Array<Found> = parts.flatMap((part) =>
    part.kind === 'block'
      ? blockText(part)
      : part.lines.flatMap((line, index) => phrasesIn(line).map((phrase) => ({ ...phrase, line: part.line + index })))
  )
  if (last?.kind === 'prose') found.push(...questionOptions(last.lines, last.line))
  return found.sort((a, b) => a.line - b.line || a.column - b.column).map(({ text }) => text)
}
