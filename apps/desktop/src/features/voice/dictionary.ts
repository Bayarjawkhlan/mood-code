import type { DictationTerm } from '@/lib/ipc'
import { isRecord, parseList } from '@/lib/parse'

export const splitSoundsLike = (text: string) =>
  text
    .split(',')
    .map((words) => words.trim())
    .filter((words) => words !== '')

const parseTerm = (raw: unknown): DictationTerm | null => {
  if (!isRecord(raw) || typeof raw.term !== 'string' || raw.term.trim() === '') return null
  const soundsLike = Array.isArray(raw.soundsLike) ? raw.soundsLike : []
  return { term: raw.term.trim(), soundsLike: soundsLike.filter((words) => typeof words === 'string') }
}

export const parseDictionary = (raw: unknown): Array<DictationTerm> => parseList(raw, parseTerm)

// "System" was the choice before dictation had a language of its own, so nobody picked a language with it.
export const parseVoiceLanguage = (raw: unknown, codes: ReadonlyArray<string>) =>
  typeof raw === 'string' && (raw === 'auto' || codes.includes(raw)) ? raw : 'en'
