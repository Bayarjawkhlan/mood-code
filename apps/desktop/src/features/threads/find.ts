import { prettyJson } from '@mood-code/protocol/tools'
import type { BotSource } from '@/features/bots/types'
import { TRIGGER_PREFIX } from '@/features/bots/views'
import type { ChatItem, SubThread, Thread, ToolItem, UserItem } from '@/features/workspace/types'
import { FIND_MATCH_LIMIT } from './constants'
import { callInfo, childThreadId } from './tool-runs'
import type { FindField, FindMatch, FindPlace, FindResult, MessageSender, ThreadMessage } from './types'
import { filterTranscript, markdownPlainText } from './utils'

const NOT_ASCII = /\P{ASCII}/u

// Keeps every line break, so line n of the folded text is line n of the original.
export const foldText = (text: string) =>
  NOT_ASCII.test(text)
    ? text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ς', 'σ')
    : text.toLowerCase()

export const queryWords = (query: string) => [...new Set(foldText(query).split(/\s+/).filter(Boolean))]

// `starts[i]` is where the folded character i begins in the original text; one more entry marks the end.
export const foldWithStarts = (text: string) => {
  if (!NOT_ASCII.test(text)) return { folded: text.toLowerCase(), startOf: (index: number) => index }
  const starts: Array<number> = []
  let folded = ''
  let at = 0
  for (const char of text) {
    const part = foldText(char)
    for (const _unit of part.split('')) starts.push(at)
    folded += part
    at += char.length
  }
  starts.push(at)
  return { folded, startOf: (index: number) => starts[index] ?? at }
}

type Span = { start: number; end: number }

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

const SNIPPET_CHARS = 220
const SNIPPET_LEAD = 32
// A one-line row shows about this much of a text, so a hit further in needs the text cut before it.
const VISIBLE_LEAD = 44

export type SnippetPart = { text: string; isHit: boolean }

export const snippetParts = (text: string, words: ReadonlyArray<string>): Array<SnippetPart> => {
  const line = text.replace(/\s+/g, ' ').trim()
  const { folded, startOf } = foldWithStarts(line)
  const spans = wordSpans(folded, words, 200).map(({ start, end }) => ({ start: startOf(start), end: startOf(end) }))
  const first = spans[0]?.start ?? 0
  let from = 0
  if (first > VISIBLE_LEAD) {
    const space = line.indexOf(' ', first - SNIPPET_LEAD)
    from = space !== -1 && space < first ? space + 1 : first - SNIPPET_LEAD
  }
  const to = Math.min(line.length, from + SNIPPET_CHARS)
  const parts: Array<SnippetPart> = []
  let at = from
  const push = (end: number, isHit: boolean) => {
    if (end > at) parts.push({ text: line.slice(at, end), isHit })
    at = Math.max(at, end)
  }
  for (const span of spans) {
    if (span.start >= to) break
    push(span.start, false)
    push(Math.min(to, span.end), true)
  }
  push(to, false)
  const [head] = parts
  if (from > 0 && head) parts[0] = head.isHit ? head : { ...head, text: `…${head.text}` }
  if (to < line.length) parts.push({ text: '…', isHit: false })
  return parts
}

const withoutEmphasis = (text: string) =>
  text
    .replace(/\*\*|~~/g, '')
    .replace(/(^|[\s(])[*_]+(?=\S)/g, '$1')
    .replace(/(\S)[*_]+(?=[\s).,:;!?]|$)/g, '$1')

// What a reply shows as text, line by line. Code keeps its characters: `__init__` is what the person looks for.
export const replyText = (markdown: string) => {
  let inFence = false
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence
        return ''
      }
      if (inFence) return line
      return line
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s{0,8}(#{1,6}|>+|[-*+]|\d+[.)])\s+/, '')
        .split('`')
        .map((part, index) => (index % 2 === 0 ? withoutEmphasis(part) : part))
        .join('')
    })
    .join('\n')
}

const joined = (parts: ReadonlyArray<string | null | undefined>) => parts.filter(Boolean).join('\n')

// Only the lines an edit changed: the diff folds the others away.
const editedLines = (item: ToolItem) =>
  joined(
    (item.edits ?? []).flatMap(({ oldText, newText }) => {
      const before = (oldText ?? '').split('\n')
      const after = (newText ?? '').split('\n')
      const old = new Set(before)
      const now = new Set(after)
      return [...after.filter((line) => !old.has(line)), ...before.filter((line) => !now.has(line))]
    })
  )

const toolName = (item: ToolItem) => {
  const call = callInfo(item)
  return call.server ? `${call.server.name} · ${call.title}` : item.name
}

const toolOutput = (item: ToolItem) => {
  const { kind } = callInfo(item)
  const output = item.output ?? ''
  if (kind === 'edit') return joined([editedLines(item), item.isError ? output : ''])
  return kind === 'command' || kind === 'read' || kind === 'search' ? output : prettyJson(output)
}

const field = (part: FindField['part'], text: string): FindField => ({ part, text, folded: foldText(text) })

export const shownPrompt = (item: UserItem) => item.request?.text ?? item.text

const promptFields = (item: UserItem) => {
  const shown = shownPrompt(item)
  const fields = [field('text', joined([shown, ...item.images.map((image) => image.name)]))]
  if (item.request?.text) fields.push(field('sent', item.text.replace(item.request.text, '')))
  return fields
}

const makeFields = (item: ChatItem): Array<FindField> => {
  switch (item.kind) {
    case 'user':
      return promptFields(item)
    case 'assistant':
      return [field('text', replyText(item.text))]
    case 'tool': {
      const call = field('text', `${toolName(item)} ${item.detail}`)
      return item.output === null || childThreadId(item) !== null ? [call] : [call, field('output', toolOutput(item))]
    }
    case 'thinking':
    case 'notice':
      return [field('text', item.text)]
    case 'questions':
      return [
        field(
          'text',
          joined(
            item.questions.flatMap(({ header, question }, index) => [
              header === question ? '' : header,
              question,
              item.answers?.[index]
            ])
          )
        )
      ]
    case 'memory':
      return [field('text', item.change.label)]
    case 'handoff':
      return [field('text', item.text)]
    case 'threadResult':
      return [field('text', joined([item.title, replyText(item.text)]))]
    case 'threadQuestion':
      return [field('text', joined([item.title, item.question, ...item.options, item.answer?.text]))]
    case 'threadHandoff':
      return [field('text', joined([item.title, item.text]))]
    case 'automationProposal':
      return [field('text', joined([item.name, item.sentence, ...item.details.map((detail) => detail.text)]))]
    case 'subThread':
      return []
  }
}

// Items are replaced, never changed, so their text is prepared once and a growing reply costs only itself.
const fieldsByItem = new WeakMap<ChatItem | SubThread, Array<FindField>>()

const cached = (key: ChatItem | SubThread, make: () => Array<FindField>) => {
  const known = fieldsByItem.get(key)
  if (known) return known
  const fields = make()
  fieldsByItem.set(key, fields)
  return fields
}

const subThreadFields = (sub: SubThread) => cached(sub, () => [field('text', joined([sub.description, sub.title]))])

const placeOf = (item: ChatItem): FindPlace => {
  switch (item.kind) {
    case 'user':
      return { kind: 'message' }
    case 'assistant':
      return { kind: 'reply' }
    case 'tool':
      return { kind: 'tool', name: toolName(item) }
    case 'thinking':
      return { kind: 'thinking' }
    case 'questions':
    case 'threadQuestion':
      return { kind: 'question' }
    case 'notice':
      return { kind: 'notice' }
    case 'memory':
      return { kind: 'memory' }
    case 'handoff':
    case 'threadHandoff':
      return { kind: 'handoff' }
    case 'threadResult':
      return { kind: 'report' }
    case 'automationProposal':
      return { kind: 'automation' }
    case 'subThread':
      return { kind: 'subagent' }
  }
}

type LineHit = { line: number; at: number; end: number }

// The lines with `word`, once each.
const linesWith = function* (folded: string, word: string): Generator<LineHit> {
  let line = 0
  let counted = 0
  for (let hit = folded.indexOf(word); hit !== -1;) {
    for (let next = folded.indexOf('\n', counted); next !== -1 && next < hit; next = folded.indexOf('\n', counted)) {
      line += 1
      counted = next + 1
    }
    const end = folded.indexOf('\n', hit)
    const stop = end === -1 ? folded.length : end
    yield { line, at: counted, end: stop }
    if (end === -1) return
    line += 1
    counted = end + 1
    hit = folded.indexOf(word, counted)
  }
}

const NEAR = 0
const SAME_LINE = 1
const APART = 2

// A text has to hold every word. Its lines with the words side by side come first, then lines with all of them; a
// text with the words on different lines counts once.
const fieldHits = (folded: string, words: ReadonlyArray<string>, phrase: string) => {
  const [first] = words
  if (first === undefined || !words.every((word) => folded.includes(word))) return []
  if (words.length === 1) return [...linesWith(folded, first)].map((hit) => ({ ...hit, rank: NEAR }))
  const hits: Array<LineHit & { rank: number }> = []
  let apart: LineHit | null = null
  for (const hit of linesWith(folded, first)) {
    apart ??= hit
    const text = folded.slice(hit.at, hit.end)
    if (text.includes(phrase)) hits.push({ ...hit, rank: NEAR })
    else if (words.every((word) => text.includes(word))) hits.push({ ...hit, rank: SAME_LINE })
  }
  return hits.length === 0 && apart ? [{ ...apart, rank: APART }] : hits
}

type FindInput = {
  items: ReadonlyArray<ChatItem>
  subThreads: ReadonlyArray<SubThread>
  shown: ReadonlySet<string>
  query: string
}

export const findInThread = ({ items, subThreads, shown, query }: FindInput): FindResult => {
  const words = queryWords(query)
  if (words.length === 0) return { matches: [], isCut: false }
  const phrase = foldText(query).trim().replace(/\s+/g, ' ')
  const byId = new Map(subThreads.map((sub) => [sub.id, sub]))
  const ranked: [Array<FindMatch>, Array<FindMatch>, Array<FindMatch>] = [[], [], []]
  let isCut = false
  for (const [index, item] of items.entries()) {
    const sub = item.kind === 'subThread' ? byId.get(item.subThreadId) : undefined
    const fields = sub ? subThreadFields(sub) : cached(item, () => makeFields(item))
    // A subagent and a sub-thread have a line in a group instead of a row of their own.
    const rowId = (sub?.kind === 'subagent' ? sub.id : childThreadId(item)) ?? item.id
    for (const { part, text, folded } of fields) {
      for (const hit of fieldHits(folded, words, phrase)) {
        const list = ranked[hit.rank]
        if (!list) continue
        if (list.length >= FIND_MATCH_LIMIT) {
          isCut = true
          break
        }
        list.push({
          id: `${item.id}:${part}:${hit.line}`,
          index,
          itemId: item.id,
          rowId,
          part,
          line: hit.line,
          rank: hit.rank,
          text,
          place: placeOf(item),
          isHidden: !shown.has(item.id)
        })
      }
    }
  }
  const matches = ranked.flat()
  return { matches: matches.slice(0, FIND_MATCH_LIMIT), isCut: isCut || matches.length > FIND_MATCH_LIMIT }
}

export const matchLine = ({ text, line, place }: FindMatch) => {
  const found = text.split('\n')[line] ?? ''
  return place.kind === 'tool' && line === 0 && found.startsWith(`${place.name} `)
    ? found.slice(place.name.length + 1)
    : found
}

// The line of a prompt that has the word.
export const matchedLine = (text: string, word: string) =>
  text.split('\n').find((line) => foldText(line).includes(word))

const requestSender = (source: BotSource, name: string | null): MessageSender => ({ kind: 'request', source, name })

// Who sent a prompt the person did not write; null for their own.
export const senderOf = (
  item: UserItem,
  isFirst: boolean,
  thread: Pick<Thread, 'schedule' | 'bot'> | undefined
): MessageSender | null => {
  if (item.request)
    return requestSender(item.request.source, item.request.trigger ?? item.request.requester ?? item.request.reference)
  if (item.wake) return { kind: 'results' }
  if (item.handoff || item.from?.kind === 'handoff') return { kind: 'handoff', name: item.from?.title ?? null }
  if (item.from) return { kind: 'thread', name: item.from.title }
  if (item.text.startsWith(TRIGGER_PREFIX)) return requestSender('trigger', null)
  if (isFirst && thread?.schedule) return { kind: 'automation' }
  if (isFirst && thread?.bot?.role === 'look') return { kind: 'bot' }
  return null
}

export const threadMessages = (
  items: ReadonlyArray<ChatItem>,
  thread: Pick<Thread, 'schedule' | 'bot'> | undefined
): Array<ThreadMessage> => {
  const messages: Array<ThreadMessage> = []
  for (const item of items) {
    const last = messages.at(-1)
    if (item.kind === 'assistant' && last) last.reply = item.text
    if (item.kind !== 'user') continue
    const sender = senderOf(item, messages.length === 0, thread)
    // What the owner asked on GitHub or in a chat app is still theirs, with the mark of where it came from.
    messages.push({ item, reply: null, sender, isMine: sender === null || item.request?.asker === 'owner' })
  }
  return messages
}

export const filterMessages = (messages: ReadonlyArray<ThreadMessage>, query: string, onlyMine: boolean) => {
  const words = queryWords(query)
  return messages.filter(({ item, isMine }) => {
    if (onlyMine && !isMine) return false
    const folded = cached(item, () => makeFields(item))[0]?.folded ?? ''
    return words.every((word) => folded.includes(word))
  })
}

export const replyPreview = (reply: string | null) => (reply === null ? '' : markdownPlainText(reply))

export const shownItemIds = (items: Array<ChatItem>, mode: Parameters<typeof filterTranscript>[1]) =>
  new Set(filterTranscript(items, mode).map((item) => item.id))

// Keeps what was picked while the list changes under it; without one, starts at the first of the best entries at or
// after the place being read.
export const pickedIndex = (
  entries: ReadonlyArray<{ id: string; index: number; rank: number }>,
  pickedId: string | null,
  readingIndex: number
) => {
  if (entries.length === 0) return -1
  const picked = pickedId === null ? -1 : entries.findIndex((entry) => entry.id === pickedId)
  if (picked !== -1) return picked
  const best = entries.filter((entry) => entry.rank === entries[0]?.rank)
  const next = best.findIndex((entry) => entry.index >= readingIndex)
  return next === -1 ? best.length - 1 : next
}

// Rows have one height but the picked one, so only those in view are built.
export const rowWindow = (
  count: number,
  rowHeight: number,
  picked: { index: number; height: number },
  scrollTop: number,
  viewHeight: number
) => {
  const extra = picked.index === -1 ? 0 : picked.height - rowHeight
  const topOf = (index: number) => index * rowHeight + (picked.index !== -1 && index > picked.index ? extra : 0)
  const indexAt = (y: number) => {
    const pickedTop = topOf(picked.index)
    if (picked.index === -1 || y < pickedTop + rowHeight) return Math.floor(y / rowHeight)
    return Math.max(picked.index, Math.floor((y - extra) / rowHeight))
  }
  const from = Math.max(0, indexAt(scrollTop) - 4)
  const to = Math.min(count, indexAt(scrollTop + viewHeight) + 5)
  return { from, to, topOf, height: topOf(count) }
}

// Escape empties the field first, so one key never loses both the text and the list.
export const escapeStep = (query: string) => (query === '' ? 'close' : 'clear')

type Focusable = Pick<HTMLElement, 'focus' | 'isConnected'>

export const focusAfterClose = <T extends Focusable>(opener: T | null, body: unknown, fallback: T | null) =>
  opener && opener !== body && opener.isConnected ? opener : fallback
