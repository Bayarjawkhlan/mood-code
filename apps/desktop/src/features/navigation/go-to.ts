import { fuzzyScore } from '@/lib/fuzzy'

export type GoToPlace = { line: number; column: number }

export type GoTo =
  | { mode: 'files'; text: string; place: GoToPlace | null }
  | { mode: 'line'; place: GoToPlace | null }
  | { mode: 'symbols'; text: string }
  | { mode: 'project'; text: string }

const placeOf = (line: string | undefined, column: string | undefined): GoToPlace | null => {
  const at = Number(line)
  return at > 0 ? { line: at, column: Math.max(Number(column) || 1, 1) } : null
}

// `src/a.ts:12:5`, as a tool prints it, and TypeScript's `src/a.ts(12,5)`.
const WITH_PLACE = /^(.*?)(?::(\d*)(?::(\d*))?:?|\((\d+)(?:,\s*(\d+))?\)?:?)$/

export const parseGoTo = (query: string): GoTo => {
  const text = query.trimStart()
  if (text.startsWith('@')) return { mode: 'symbols', text: text.slice(1).trim() }
  if (text.startsWith('#')) return { mode: 'project', text: text.slice(1).trim() }
  const found = WITH_PLACE.exec(text.trim())
  const place = found ? placeOf(found[2] ?? found[4], found[3] ?? found[5]) : null
  const name = (found?.[1] ?? text).trim().replace(/^\.\//, '')
  return text.startsWith(':') ? { mode: 'line', place } : { mode: 'files', text: name, place }
}

const RECENT_BONUS = 8

const fileScore = (query: string, path: string) => {
  const score = fuzzyScore(query, path)
  if (score < 0) return -1
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const wanted = query.toLowerCase()
  return score + (name.includes(wanted) ? 20 : 0) + (name.startsWith(wanted) ? 5 : 0) - path.length / 100
}

const best = <T>(items: ReadonlyArray<T>, limit: number, scoreOf: (item: T) => number): Array<T> =>
  items
    .map((item) => ({ item, score: scoreOf(item) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item }) => item)

export const rankedFiles = (
  files: ReadonlyArray<string>,
  recent: ReadonlyArray<string>,
  query: string,
  limit: number
): Array<string> => {
  const used = new Set(recent)
  return best(files, limit, (path) => {
    const score = fileScore(query, path)
    return score < 0 ? -1 : Math.max(score, 0) + (used.has(path) ? RECENT_BONUS : 0)
  })
}

export const rankedNames = <T extends { name: string }>(items: ReadonlyArray<T>, query: string): Array<T> =>
  best(items, items.length, ({ name }) => {
    const score = fuzzyScore(query, name)
    if (score < 0) return -1
    const at = name.toLowerCase().indexOf(query.toLowerCase())
    return Math.max(score + (at === 0 ? 10 : at > 0 ? 5 : 0) - name.length / 100, 0)
  })
