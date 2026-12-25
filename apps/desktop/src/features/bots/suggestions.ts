import { withoutHidden } from '@mood-code/protocol/hidden'
import { isRecord, numberOr, oneOf, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import { safeLink } from './board'
import {
  ITEM_NOTE_MAX_CHARS,
  ITEM_TITLE_MAX_CHARS,
  SUGGESTIONS_OPEN_MAX,
  SUGGESTIONS_PER_LOOK,
  SUGGESTIONS_REMEMBERED,
  WHY_MAX_CHARS
} from './constants'
import type { Suggestion } from './types'

type Refusal = { refusal: string }

export type SuggestionDraft = Pick<Suggestion, 'title' | 'why' | 'ask' | 'link'>

// The words without case, marks and spaces, so a small rewording does not bring a dismissed one back.
const keyOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const isSame = (a: SuggestionDraft, b: SuggestionDraft) =>
  keyOf(a.title) === keyOf(b.title) || keyOf(a.ask) === keyOf(b.ask) || (a.link !== null && a.link === b.link)

export const suggestionDraftOf = (args: Json): SuggestionDraft | Refusal => {
  const read = (key: 'title' | 'why' | 'ask', max: number) => {
    const value = typeof args[key] === 'string' ? withoutHidden(args[key]).trim() : ''
    return value !== '' && value.length <= max ? value : null
  }
  const title = read('title', ITEM_TITLE_MAX_CHARS)?.replace(/\s+/g, ' ')
  const why = read('why', WHY_MAX_CHARS)
  const ask = read('ask', ITEM_NOTE_MAX_CHARS)
  if (!title) return { refusal: `title must have 1 to ${ITEM_TITLE_MAX_CHARS} characters.` }
  if (why === null) return { refusal: `why must have 1 to ${WHY_MAX_CHARS} characters.` }
  if (ask === null) return { refusal: `ask must have 1 to ${ITEM_NOTE_MAX_CHARS} characters.` }
  if (args.link === undefined) return { title, why, ask, link: null }
  const link = typeof args.link === 'string' ? safeLink(args.link) : null
  return link === null ? { refusal: 'link must be a full https address.' } : { title, why, ask, link }
}

// Why the suggestion is not taken, for the agent; null when it is.
export const refusalOf = (known: ReadonlyArray<Suggestion>, draft: SuggestionDraft, lookId: string) => {
  const same = known.find((suggestion) => isSame(suggestion, draft))
  if (same?.state === 'dismissed') return 'The owner dismissed this before. Do not suggest it again.'
  if (same) return `This is already ${same.state === 'open' ? 'suggested' : 'started'}: "${same.title}".`
  if (known.filter((suggestion) => suggestion.lookId === lookId).length >= SUGGESTIONS_PER_LOOK)
    return `That is ${SUGGESTIONS_PER_LOOK} suggestions in this look, which is the most. End the turn.`
  if (known.filter((suggestion) => suggestion.state === 'open').length >= SUGGESTIONS_OPEN_MAX)
    return `The owner has ${SUGGESTIONS_OPEN_MAX} open suggestions, which is the most. End the turn.`
  return null
}

export const remembered = (suggestions: ReadonlyArray<Suggestion>) => {
  const settled = suggestions.filter((suggestion) => suggestion.state !== 'open')
  const gone = new Set(settled.slice(SUGGESTIONS_REMEMBERED).map((suggestion) => suggestion.id))
  return gone.size === 0 ? [...suggestions] : suggestions.filter((suggestion) => !gone.has(suggestion.id))
}

export const newCount = (suggestions: ReadonlyArray<Suggestion>, seenAt: number) =>
  suggestions.filter((suggestion) => suggestion.state === 'open' && suggestion.at > seenAt).length

export const parseSuggestion = (raw: unknown): Suggestion | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') return null
  if (typeof raw.why !== 'string' || typeof raw.ask !== 'string') return null
  return {
    id: raw.id,
    title: raw.title,
    why: raw.why,
    ask: raw.ask,
    link: safeLink(stringOr(raw.link, null)),
    at: numberOr(raw.at, 0),
    lookId: stringOr(raw.lookId, ''),
    state: oneOf(raw.state, ['open', 'started', 'dismissed'], 'open'),
    ...(typeof raw.chatId === 'string' && { chatId: raw.chatId })
  }
}
