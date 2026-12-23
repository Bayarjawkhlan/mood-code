import { isRecord } from '@/lib/parse'
import type { HistoryField, SearchHistory } from './types'

const MAX_ENTRIES = 50
const MAX_FOLDERS = 60

export type SearchHistories = Readonly<Record<string, SearchHistory>>

const EMPTY: SearchHistory = { query: [], replacement: [], include: [], exclude: [] }

const FIELDS: ReadonlyArray<HistoryField> = ['query', 'replacement', 'include', 'exclude']

export const historyOf = (histories: SearchHistories, root: string) => histories[root] ?? EMPTY

// Newest last; an entry used again moves to the end. The folder searched last stays longest.
export const remembered = (
  histories: SearchHistories,
  root: string,
  used: Partial<Record<HistoryField, string>>
): SearchHistories => {
  const before = historyOf(histories, root)
  const added = (field: HistoryField) => {
    const text = used[field]
    if (!text || before[field].at(-1) === text) return before[field]
    return [...before[field].filter((entry) => entry !== text), text].slice(-MAX_ENTRIES)
  }
  const after: SearchHistory = {
    query: added('query'),
    replacement: added('replacement'),
    include: added('include'),
    exclude: added('exclude')
  }
  if (FIELDS.every((field) => after[field] === before[field])) return histories
  const { [root]: _old, ...rest } = histories
  return Object.fromEntries([...Object.entries(rest), [root, after] as const].slice(-MAX_FOLDERS))
}

const parseEntries = (raw: unknown) =>
  Array.isArray(raw) ? raw.filter((entry) => typeof entry === 'string' && entry !== '').slice(-MAX_ENTRIES) : []

export const parseHistories = (raw: unknown): SearchHistories =>
  isRecord(raw)
    ? Object.fromEntries(
        Object.entries(raw)
          .filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))
          .slice(-MAX_FOLDERS)
          .map(([root, history]) => [
            root,
            {
              query: parseEntries(history.query),
              replacement: parseEntries(history.replacement),
              include: parseEntries(history.include),
              exclude: parseEntries(history.exclude)
            }
          ])
      )
    : {}
