import { parentFolder, relativeTo } from '@/features/files/paths'
import type { CodeSymbol } from '@/features/symbols/types'

export const crumbFolders = (root: string, path: string) => {
  const folders: Array<string> = []
  for (let folder = parentFolder(path); relativeTo(root, folder) !== ''; folder = parentFolder(folder)) {
    folders.unshift(folder)
  }
  return folders
}

type Level = { symbols: ReadonlyArray<CodeSymbol>; here: CodeSymbol | null }

// One level for each symbol around the cursor, and one more for what the innermost of them holds.
export const symbolLevels = (symbols: ReadonlyArray<CodeSymbol>, chain: ReadonlyArray<CodeSymbol>): Array<Level> => {
  const levels = chain.map((here, index): Level => ({ symbols: chain[index - 1]?.children ?? symbols, here }))
  const inside = chain.length === 0 ? symbols : (chain.at(-1)?.children ?? [])
  return inside.length > 0 ? [...levels, { symbols: inside, here: null }] : levels
}
