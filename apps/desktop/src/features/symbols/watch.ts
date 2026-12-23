import { StreamLanguage, ensureSyntaxTree, language } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { useEffect } from 'react'
import { onDocChange, onParsed, stateOfDoc } from '@/features/editor/buffers'
import { useStatus } from '@/features/editor/status'
import { canListSymbols, documentSymbols, onServerReady } from '@/features/language-server/utils'
import { ipc } from '@/lib/ipc'
import { useSymbols } from './store'
import { symbolsInTree } from './syntax'
import type { CodeSymbol } from './types'
import { fromScan, fromServer, mapSymbols } from './utils'

const REFRESH_DELAY_MS = 250
const PARSE_BUDGET_MS = 40
// Past this many, moving each one along with every key would be felt; they catch up with the next look.
const MAX_MAPPED = 3_000

const watched = new Map<string, number>()
const waiting = new Map<string, ReturnType<typeof setTimeout>>()

// Null while the grammar still reads the text; it goes on where it stopped the next time.
const fromTree = (state: EditorState): Array<CodeSymbol> | null => {
  const own = state.facet(language)
  if (!own || own instanceof StreamLanguage) return []
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS)
  return tree && symbolsInTree(state.doc, tree)
}

const fromServerOf = async (path: string) => {
  if (!canListSymbols(path)) return null
  const answer = await documentSymbols(path).catch(() => null)
  return answer && { doc: answer.doc, symbols: fromServer(answer.doc, answer.symbols) }
}

const find = async (path: string, state: EditorState) => {
  const { doc } = state
  const answer = await fromServerOf(path)
  if (answer) return answer
  const parsed = fromTree(state)
  if (parsed === null) return null
  if (parsed.length > 0) return { doc, symbols: parsed }
  return { doc, symbols: fromScan(doc, await ipc.symbolsInText(path, doc.toString())) }
}

const refresh = async (path: string) => {
  waiting.delete(path)
  const state = stateOfDoc(path)
  if (!state || !watched.has(path)) return
  if (useStatus.getState().large[path]) {
    useSymbols.getState().setSymbols(path, { doc: state.doc, symbols: [] })
    return
  }
  try {
    const found = await find(path, state)
    // Typing meanwhile has asked for another look already.
    if (!watched.has(path) || stateOfDoc(path)?.doc.eq(state.doc) !== true) return
    if (!found) refreshSoon(path)
    else if (found.doc.eq(state.doc)) useSymbols.getState().setSymbols(path, found)
  } catch (error) {
    console.error('Could not list the symbols', error)
  }
}

const refreshSoon = (path: string, delay = REFRESH_DELAY_MS) => {
  if (!watched.has(path)) return
  clearTimeout(waiting.get(path))
  waiting.set(
    path,
    setTimeout(() => void refresh(path), delay)
  )
}

const countOf = (symbols: ReadonlyArray<CodeSymbol>): number =>
  symbols.reduce((total, symbol) => total + 1 + countOf(symbol.children), 0)

onDocChange((path, changes, doc) => {
  const known = useSymbols.getState().byPath[path]
  if (known && known.doc.length === changes.length && countOf(known.symbols) <= MAX_MAPPED)
    useSymbols.getState().setSymbols(path, { doc, symbols: mapSymbols(known.symbols, changes) })
  refreshSoon(path)
})

onParsed((path) => {
  if (!waiting.has(path)) refreshSoon(path)
})

onServerReady(() => {
  for (const path of watched.keys()) refreshSoon(path)
})

export const useWatchedSymbols = (path: string | null) => {
  useEffect(() => {
    if (path === null) return
    watched.set(path, (watched.get(path) ?? 0) + 1)
    refreshSoon(path, 0)
    return () => {
      const left = (watched.get(path) ?? 1) - 1
      if (left > 0) {
        watched.set(path, left)
        return
      }
      watched.delete(path)
      clearTimeout(waiting.get(path))
      waiting.delete(path)
      useSymbols.getState().setSymbols(path, null)
    }
  }, [path])
}
