import type { SymbolKind } from '@/lib/ipc'

// Offsets into the document as it is now. `line` is where the name stands, counted from 1.
export type CodeSymbol = {
  name: string
  kind: SymbolKind
  from: number
  to: number
  nameFrom: number
  nameTo: number
  children: ReadonlyArray<CodeSymbol>
}

export type FlatSymbol = { symbol: CodeSymbol; depth: number; id: string }
