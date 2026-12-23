import type { Text } from '@codemirror/state'
import type { SymbolKind } from '@/lib/ipc'

// Offsets into the document as it is now.
export type CodeSymbol = {
  name: string
  kind: SymbolKind
  from: number
  to: number
  nameFrom: number
  nameTo: number
  children: ReadonlyArray<CodeSymbol>
}

export type FileSymbols = { doc: Text; symbols: ReadonlyArray<CodeSymbol> }

export type FlatSymbol = { symbol: CodeSymbol; depth: number; id: string }

export type OutlineRow = FlatSymbol & { hasChildren: boolean; isFolded: boolean }
