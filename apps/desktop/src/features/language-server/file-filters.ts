import type { FileOperationFilter } from './types'

const SPECIAL = /\*\*\/?|\*|\?|\[!?|[{},]|[.+^$()|\\/]/g

// The patterns of the protocol: * and ? inside a name, ** across folders, {a,b} and [a-z].
export const globPattern = (glob: string, ignoreCase = false) => {
  let depth = 0
  const source = glob.replace(SPECIAL, (part) => {
    switch (part) {
      case '**/':
        return '(?:[^/]*/)*'
      case '**':
        return '.*'
      case '*':
        return '[^/]*'
      case '?':
        return '[^/]'
      case '[':
        return '['
      case '[!':
        return '[^'
      case '{':
        depth++
        return '(?:'
      case '}':
        if (depth === 0) return '\\}'
        depth--
        return ')'
      case ',':
        return depth > 0 ? '|' : ','
      default:
        return `\\${part}`
    }
  })
  return new RegExp(`^${source}$`, ignoreCase ? 'i' : '')
}

export const matchesFilters = (filters: ReadonlyArray<FileOperationFilter>, path: string, isDir?: boolean) =>
  filters.some(({ scheme, pattern }) => {
    if (scheme !== undefined && scheme !== 'file') return false
    if (isDir !== undefined && pattern.matches !== undefined && pattern.matches !== (isDir ? 'folder' : 'file'))
      return false
    try {
      return globPattern(pattern.glob, pattern.options?.ignoreCase).test(path)
    } catch {
      return false
    }
  })
