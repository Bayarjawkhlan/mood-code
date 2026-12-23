import { useEffect, useRef, useState } from 'react'
import { unsavedTexts } from '@/features/editor/buffers'
import { isInside } from '@/features/files/paths'
import { pathFromUri } from '@/features/language-server/protocol'
import type { LspSymbolInformation } from '@/features/language-server/types'
import { projectSymbolRequests } from '@/features/language-server/utils'
import { kindOfLsp } from '@/features/symbols/utils'
import { ipc } from '@/lib/ipc'
import type { SymbolKind } from '@/lib/ipc'
import { rankedNames } from './go-to'

export type ProjectSymbol = {
  path: string
  name: string
  kind: SymbolKind
  line: number
  column: number
  length: number
  container: string | null
}

type Found = { symbols: ReadonlyArray<ProjectSymbol>; total: number; status: 'searching' | 'done' | 'failed' }

const NOTHING: Found = { symbols: [], total: 0, status: 'searching' }

export const unsavedIn = (root: string) =>
  unsavedTexts()
    .filter(({ path }) => isInside(root, path))
    .map(({ path, text }) => ({ path, text }))

const fromServer = (root: string, items: ReadonlyArray<LspSymbolInformation>): Array<ProjectSymbol> =>
  items.flatMap(({ name, kind, containerName, location: { uri, range } }) => {
    const path = pathFromUri(uri)
    if (path === null || !isInside(root, path) || path.includes('/node_modules/')) return []
    const line = (range?.start.line ?? 0) + 1
    const column = range?.start.character ?? 0
    return [{ path, name, kind: kindOfLsp(kind), line, column, length: 0, container: containerName ?? null }]
  })

// A server gives the start of the whole declaration, which may stand on a line above the name.
const LINES_APART = 3

export const withServerSymbols = (
  known: ReadonlyArray<ProjectSymbol>,
  added: ReadonlyArray<ProjectSymbol>,
  query: string
) => {
  const isKnown = (symbol: ProjectSymbol) =>
    known.some(
      ({ path, name, line }) =>
        path === symbol.path && name === symbol.name && Math.abs(line - symbol.line) <= LINES_APART
    )
  const fresh = added.filter((symbol) => !isKnown(symbol))
  return fresh.length === 0 ? known : rankedNames([...known, ...fresh], query)
}

// The list from the text answers at once; what language servers know is added when it comes.
export const useProjectSymbols = (root: string, query: string): Found => {
  const [found, setFound] = useState<Found>(NOTHING)
  const lookedAtRef = useRef<string | null>(null)

  useEffect(() => {
    let isOver = false
    const isFresh = lookedAtRef.current !== root
    const add = (items: Array<LspSymbolInformation> | null) => {
      if (isOver || !items) return
      const added = fromServer(root, items)
      setFound((now) => {
        const symbols = withServerSymbols(now.symbols, added, query)
        return { ...now, symbols, total: now.total + symbols.length - now.symbols.length }
      })
    }
    const search = async () => {
      try {
        const { hits, total } = await ipc.symbolsSearch(root, query, { isExact: false, isFresh }, unsavedIn(root))
        if (isOver) return
        lookedAtRef.current = root
        setFound({ symbols: hits, total, status: 'done' })
      } catch (error) {
        console.error('Could not look for symbols', error)
        if (!isOver) setFound({ symbols: [], total: 0, status: 'failed' })
      }
      if (query !== '' && !isOver) for (const request of projectSymbolRequests(root, query)) void request.then(add)
    }
    void search()
    return () => {
      isOver = true
    }
  }, [root, query])

  return found
}
