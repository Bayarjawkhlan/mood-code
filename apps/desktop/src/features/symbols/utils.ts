import type { ChangeDesc, Text } from '@codemirror/state'
import { toOffset } from '@/features/language-server/protocol'
import type { LspDocumentSymbol, LspSymbolInformation } from '@/features/language-server/types'
import type { ScannedSymbol, SymbolKind } from '@/lib/ipc'
import type { CodeSymbol, FlatSymbol, OutlineRow } from './types'

// The kinds of the Language Server Protocol, by number.
const LSP_KINDS: Partial<Record<number, SymbolKind>> = {
  2: 'module',
  3: 'module',
  4: 'module',
  5: 'class',
  6: 'method',
  9: 'method',
  10: 'enum',
  11: 'interface',
  12: 'function',
  23: 'class',
  26: 'type'
}

export const kindOfLsp = (kind: number): SymbolKind => LSP_KINDS[kind] ?? 'variable'

const isTree = (item: LspDocumentSymbol | LspSymbolInformation): item is LspDocumentSymbol => 'selectionRange' in item

type Open = Omit<CodeSymbol, 'children'> & { children: Array<Open> }

// Puts symbols in document order under the one that holds them.
const nested = (symbols: ReadonlyArray<Omit<CodeSymbol, 'children'>>): Array<CodeSymbol> => {
  const top: Array<Open> = []
  const open: Array<Open> = []
  for (const symbol of symbols.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    while (open.length > 0 && (open.at(-1)?.to ?? 0) <= symbol.from) open.pop()
    const next: Open = { ...symbol, children: [] }
    ;(open.at(-1)?.children ?? top).push(next)
    open.push(next)
  }
  return top
}

export const fromServer = (
  doc: Text,
  items: ReadonlyArray<LspDocumentSymbol | LspSymbolInformation>
): Array<CodeSymbol> => {
  const treeOf = (symbols: ReadonlyArray<LspDocumentSymbol>): Array<CodeSymbol> =>
    symbols
      .map((symbol) => ({
        name: symbol.name,
        kind: kindOfLsp(symbol.kind),
        from: toOffset(doc, symbol.range.start),
        to: toOffset(doc, symbol.range.end),
        nameFrom: toOffset(doc, symbol.selectionRange.start),
        nameTo: toOffset(doc, symbol.selectionRange.end),
        children: treeOf(symbol.children ?? [])
      }))
      .toSorted((a, b) => a.from - b.from)
  const trees = items.filter(isTree)
  if (trees.length > 0) return treeOf(trees)
  return nested(
    items.flatMap((item) => {
      if (isTree(item) || !item.location.range) return []
      const from = toOffset(doc, item.location.range.start)
      const to = toOffset(doc, item.location.range.end)
      return [{ name: item.name, kind: kindOfLsp(item.kind), from, to, nameFrom: from, nameTo: from }]
    })
  )
}

export const fromScan = (doc: Text, symbols: ReadonlyArray<ScannedSymbol>): Array<CodeSymbol> =>
  nested(
    symbols
      .filter(({ line }) => line <= doc.lines)
      .map(({ name, kind, line, column, length, endLine }) => {
        const nameFrom = Math.min(doc.line(line).from + column, doc.length)
        const nameTo = Math.min(nameFrom + length, doc.length)
        const { from } = doc.line(line)
        const { to } = doc.line(Math.min(Math.max(endLine, line), doc.lines))
        return { name, kind, from, to, nameFrom, nameTo }
      })
  )

export const mapSymbols = (symbols: ReadonlyArray<CodeSymbol>, changes: ChangeDesc): Array<CodeSymbol> =>
  symbols.map((symbol) => ({
    ...symbol,
    from: changes.mapPos(symbol.from, 1),
    to: changes.mapPos(symbol.to, -1),
    nameFrom: changes.mapPos(symbol.nameFrom, 1),
    nameTo: changes.mapPos(symbol.nameTo, -1),
    children: mapSymbols(symbol.children, changes)
  }))

// The symbols around a place, outermost first.
export const symbolsAround = (symbols: ReadonlyArray<CodeSymbol>, pos: number): Array<CodeSymbol> => {
  const chain: Array<CodeSymbol> = []
  let level = symbols
  while (true) {
    const around = level.findLast((symbol) => symbol.from <= pos && pos <= symbol.to)
    if (!around) return chain
    chain.push(around)
    level = around.children
  }
}

export const flatten = (symbols: ReadonlyArray<CodeSymbol>): Array<FlatSymbol> => {
  const flat: Array<FlatSymbol> = []
  const add = (level: ReadonlyArray<CodeSymbol>, depth: number, parent: string) => {
    const seen = new Map<string, number>()
    for (const symbol of level) {
      // Two of the same name beside each other: overloads, or an `impl` for each trait.
      const count = seen.get(symbol.name) ?? 0
      seen.set(symbol.name, count + 1)
      const id = `${parent}/${symbol.name}${count > 0 ? `#${count}` : ''}`
      flat.push({ symbol, depth, id })
      add(symbol.children, depth + 1, id)
    }
  }
  add(symbols, 0, '')
  return flat
}

export const placeOf = (doc: Text, symbol: CodeSymbol) => {
  const line = doc.lineAt(Math.min(symbol.nameFrom, doc.length))
  return { line: line.number, column: symbol.nameFrom - line.from, length: symbol.nameTo - symbol.nameFrom }
}

// Where a line and a column from 0 are, in a text that may have become shorter meanwhile.
export const offsetAt = (doc: Text, line: number, column: number) => {
  const { from, to } = doc.line(Math.min(Math.max(line, 1), doc.lines))
  return Math.min(from + column, to)
}

// With a filter, what matches and what it is inside of, unfolded.
export const outlineRows = (
  flat: ReadonlyArray<FlatSymbol>,
  isFolded: (id: string) => boolean,
  filter: string
): Array<OutlineRow> => {
  const wanted = filter.trim().toLowerCase()
  const rowOf = (item: FlatSymbol, index: number) => ({
    ...item,
    hasChildren: (flat[index + 1]?.depth ?? 0) > item.depth,
    isFolded: !wanted && isFolded(item.id)
  })
  if (wanted) {
    let kept = 0
    return flat
      .map(rowOf)
      .toReversed()
      .filter(({ symbol, depth }) => {
        const isKept = depth < kept || symbol.name.toLowerCase().includes(wanted)
        if (isKept) kept = depth
        return isKept
      })
      .toReversed()
  }
  let hiddenBelow = Infinity
  return flat.map(rowOf).filter((row) => {
    if (row.depth > hiddenBelow) return false
    hiddenBelow = row.isFolded && row.hasChildren ? row.depth : Infinity
    return true
  })
}
