export type MarkedPart = { text: string; isMatch?: boolean }

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function markWords(text: string, query: string): MarkedPart[] {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [{ text }]
  const pattern = new RegExp(`(${words.map(escaped).join('|')})`, 'gi')
  return text
    .split(pattern)
    .map((part, index) => (index % 2 === 1 ? { text: part, isMatch: true } : { text: part }))
    .filter((part) => part.text !== '')
}
