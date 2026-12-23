const NOT_ASCII = /\P{ASCII}/u

// A letter with its marks, or a Hangul syllable written as separate letters, as macOS spells file names.
const CLUSTER = /[\u1100-\u115f][\u1160-\u11a7]+[\u11a8-\u11ff]*|[^]\p{M}*/gu

// Only Latin letters lose their accents: й, ё and が are letters of their own.
export const foldText = (text: string) =>
  NOT_ASCII.test(text)
    ? text
        .normalize('NFD')
        .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
        .normalize('NFC')
        .toLowerCase()
        .replaceAll('ς', 'σ')
        .replaceAll('ß', 'ss')
    : text.toLowerCase()

export const queryWords = (query: string) => [...new Set(foldText(query).split(/\s+/).filter(Boolean))]

export const foldWithPlaces = (text: string) => {
  if (!NOT_ASCII.test(text)) {
    const same = (index: number) => index
    return { folded: text.toLowerCase(), startOf: same, endOf: same }
  }
  const starts: Array<number> = []
  const ends: Array<number> = []
  let folded = ''
  for (const { 0: cluster, index } of text.matchAll(CLUSTER)) {
    const part = foldText(cluster)
    folded += part
    while (starts.length < folded.length) {
      starts.push(index)
      ends.push(index + cluster.length)
    }
  }
  return {
    folded,
    startOf: (index: number) => starts[index] ?? text.length,
    endOf: (index: number) => (index === 0 ? 0 : (ends[index - 1] ?? text.length))
  }
}

export type Span = { start: number; end: number }

export const wordSpans = (folded: string, words: ReadonlyArray<string>, limit = Infinity): Array<Span> => {
  const spans: Array<Span> = []
  for (const word of words) {
    for (let at = folded.indexOf(word); at !== -1 && spans.length < limit; at = folded.indexOf(word, at + word.length))
      spans.push({ start: at, end: at + word.length })
  }
  spans.sort((a, b) => a.start - b.start)
  const merged: Array<Span> = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}

export const firstLineWith = (text: string, query: string) => {
  const folded = foldText(text)
  const [hit] = wordSpans(folded, queryWords(query))
  return hit ? folded.slice(0, hit.start).split('\n').length - 1 : 0
}

const SNIPPET_CHARS = 220
const SNIPPET_LEAD = 32
// A one-line row shows about this much of a text, so a hit further in needs the text cut before it.
const VISIBLE_LEAD = 44

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// The start of the character, emoji sequence included, that holds this place.
const charStart = (text: string, index: number) =>
  NOT_ASCII.test(text) ? (graphemes.segment(text).containing(index)?.index ?? index) : index

const charEnd = (text: string, index: number) => {
  if (!NOT_ASCII.test(text)) return index
  const char = graphemes.segment(text).containing(index)
  return char && char.index < index ? char.index + char.segment.length : index
}

export type SnippetPart = { text: string; isHit: boolean }

export const snippetParts = (text: string, words: ReadonlyArray<string>): Array<SnippetPart> => {
  const line = text.replace(/\s+/g, ' ').trim()
  const { folded, startOf, endOf } = foldWithPlaces(line)
  const spans = wordSpans(folded, words, 200)
  const first = spans[0] ? startOf(spans[0].start) : 0
  let from = 0
  if (first > VISIBLE_LEAD) {
    const space = line.indexOf(' ', first - SNIPPET_LEAD)
    from = space !== -1 && space < first ? space + 1 : charStart(line, first - SNIPPET_LEAD)
  }
  const to = charStart(line, Math.min(line.length, from + SNIPPET_CHARS))
  const parts: Array<SnippetPart> = []
  let at = from
  const push = (end: number, isHit: boolean) => {
    if (end > at) parts.push({ text: line.slice(at, end), isHit })
    at = Math.max(at, end)
  }
  for (const span of spans) {
    const start = charStart(line, startOf(span.start))
    if (start >= to) break
    push(start, false)
    push(Math.min(to, charEnd(line, endOf(span.end))), true)
  }
  push(to, false)
  const [head] = parts
  if (from > 0 && head) {
    if (head.isHit) parts.unshift({ text: '…', isHit: false })
    else parts[0] = { ...head, text: `…${head.text}` }
  }
  if (to < line.length) parts.push({ text: '…', isHit: false })
  return parts
}

const ESCAPABLE = /\\([!-/:-@[-`{-~])/g
const ESCAPED = 0xe000
const CODE = 0xe100

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

const PREFIX = /^\s*(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/
// Table rulers, thematic breaks, setext underlines and link definitions show nothing of their own.
const SILENT = /^\s*(\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?|=+|([-*_])(\s*\3){2,}|\[[^\]^]+\]:\s+\S.*)\s*$/

const shownLine = (line: string, isTable: boolean) => {
  let rest = line
  for (let prefix = PREFIX.exec(rest); prefix; prefix = PREFIX.exec(rest)) rest = rest.slice(prefix[0].length)
  if (SILENT.test(rest)) return ''
  const codes: Array<string> = []
  const text = rest
    .replace(/(?<![\\`])(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, _ticks: string, code: string) => {
      codes.push(code.replaceAll(String.raw`\|`, '|'))
      return String.fromCharCode(CODE + codes.length - 1)
    })
    .replace(ESCAPABLE, (_, char: string) => String.fromCharCode(ESCAPED + char.charCodeAt(0)))
    .replace(/!\[[^\]]*\](\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/\[([^\]]+)\](\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, '$1')
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, '$1')
  return (isTable ? text.replaceAll('|', ' ').trim() : text)
    .replace(/\*\*|~~/g, '')
    .replace(/(^|[^\p{L}\p{N}_*])[*_]+(?=\S)/gu, '$1')
    .replace(/([^\s*_])[*_]+(?=[^\p{L}\p{N}_*]|$)/gu, '$1')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (entity, name: string) => ENTITIES[name] ?? entity)
    .replace(/[\ue000-\ue0ff]/g, (char) => String.fromCharCode(char.charCodeAt(0) - ESCAPED))
    .replace(/[\ue100-\uf8ff]/g, (char) => codes[char.charCodeAt(0) - CODE] ?? '')
}

const TABLE_RULER = /^[\s>]*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

const tableLines = (lines: ReadonlyArray<string>) => {
  const inTable = new Set<number>()
  for (const [index, line] of lines.entries()) {
    if (!line.includes('|') || !TABLE_RULER.test(line) || !lines[index - 1]?.includes('|')) continue
    inTable.add(index - 1)
    for (let row = index; lines[row]?.trim(); row += 1) inTable.add(row)
  }
  return inTable
}

// A reply as the thread shows it, line for line with its Markdown.
export const replyText = (markdown: string) => {
  const lines = markdown.split('\n')
  const inTable = tableLines(lines)
  let fence: string | null = null
  return lines
    .map((line, index) => {
      const mark = /^\s*(?:>\s?|[-*+]\s+|\d+[.)]\s+)*(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence !== null) {
        if (!mark?.startsWith(fence)) return line
        fence = null
        return ''
      }
      if (mark === undefined) return shownLine(line, inTable.has(index))
      fence = mark
      return ''
    })
    .join('\n')
}

const squeeze = (text: string, dropped: RegExp) => text.replace(dropped, '')

// Where each character left by `squeeze` was.
const squeezedPlaces = (text: string, dropped: RegExp) => {
  const gone = new Set([...text.matchAll(dropped)].flatMap(({ 0: sign, index }) => [index, index + sign.length - 1]))
  return Array.from({ length: text.length }, (_, index) => index).filter((index) => !gone.has(index))
}

const SPACES = /\s/g
const SIGNS = /[\s\p{P}\p{S}]/gu

const lineSpans = (text: string) => {
  const lines: Array<Span> = []
  let start = 0
  for (const line of text.split('\n')) {
    lines.push({ start, end: start + line.length })
    start += line.length + 1
  }
  return lines
}

const occurrences = (text: string, needle: string) => {
  const places: Array<number> = []
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) places.push(at)
  return places
}

const NEEDLES = [
  { lead: 24, rest: 72 },
  { lead: 8, rest: 24 },
  { lead: 0, rest: 0 }
]

export type FoundLine = { text: string; line: number }

// Which word of the text on screen is the one the list shows. The two differ in what Markdown and code colouring add
// or drop, so whole lines are compared first, then the letters around the word, each by how often it came before.
export const shownSpan = (shown: string, { text, line }: FoundLine, words: ReadonlyArray<string>): Span | null => {
  const spans = wordSpans(shown, words)
  const source = foldText(text)
  const lines = lineSpans(source)
  const wanted = lines[line]
  if (!wanted || spans.length === 0) return null
  const wantedText = source.slice(wanted.start, wanted.end)
  const [hit] = wordSpans(wantedText, words)
  if (!hit) return null
  const nearest = (place: number) =>
    spans.reduce((best, span) => {
      const distance = (it: Span) => (place >= it.start && place < it.end ? 0 : Math.abs(it.start - place))
      return distance(span) < distance(best) ? span : best
    })

  for (const dropped of [SPACES, SIGNS]) {
    const key = squeeze(wantedText, dropped)
    if (key === '') continue
    const isSame = ({ start, end }: Span, from: string) =>
      end - start >= key.length && squeeze(from.slice(start, end), dropped) === key
    const before = lines.slice(0, line).filter((it) => isSame(it, source)).length
    const same = lineSpans(shown).filter((it) => isSame(it, shown))
    const found = same[Math.min(before, same.length - 1)]
    if (!found) continue
    const places = squeezedPlaces(shown.slice(found.start, found.end), dropped)
    return nearest(found.start + (places[squeeze(wantedText.slice(0, hit.start), dropped).length] ?? 0))
  }

  const whole = squeeze(source, SIGNS)
  const screen = squeeze(shown, SIGNS)
  const place = squeeze(source.slice(0, wanted.start + hit.start), SIGNS).length
  const lineStart = squeeze(source.slice(0, wanted.start), SIGNS).length
  const lineEnd = lineStart + squeeze(wantedText, SIGNS).length
  const word = squeeze(wantedText.slice(hit.start, hit.end), SIGNS).length
  for (const { lead, rest } of NEEDLES) {
    const from = Math.max(lineStart, place - lead)
    const needle = whole.slice(from, Math.min(lineEnd, place + Math.max(rest, word)))
    if (needle === '') continue
    const before = occurrences(whole, needle).filter((start) => start < from).length
    const same = occurrences(screen, needle)
    const found = same[Math.min(before, same.length - 1)]
    if (found !== undefined) return nearest(squeezedPlaces(shown, SIGNS)[found + place - from] ?? 0)
  }
  return null
}
