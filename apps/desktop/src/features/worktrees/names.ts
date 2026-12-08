import { SLUG_WORDS, SLUG_WORD_CHARS } from './constants'

// Lowercase ASCII words of the prompt and a random tail, so two threads with the same prompt never share a branch.
export const worktreeSlug = (text: string, tail: string) => {
  const words = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, SLUG_WORDS)
    .join('-')
    .slice(0, SLUG_WORD_CHARS)
    .replace(/-+$/, '')
  const suffix = tail.replace(/[^a-z0-9]/g, '').slice(0, 4)
  return words ? `${words}-${suffix}` : `thread-${suffix}`
}

export const formatSize = (bytes: number) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 || value >= 10 ? 0 : 1)} ${units[unit] ?? 'B'}`
}
