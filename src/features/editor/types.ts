export type FileTab = { kind: 'file'; id: string; path: string; name: string }

// `mode` and `hideWhitespace` start from Settings → Editor when the tab opens, then belong to the tab.
export type DiffTab = {
  kind: 'diff'
  id: string
  path: string
  name: string
  root: string
  relativePath: string
  mode: DiffMode
  hideWhitespace: boolean
}

export type EditorTab = FileTab | DiffTab

export type DiffMode = 'split' | 'inline'

// `line` is 1-based; `column` and `length` count UTF-16 code units within that line.
export type EditorReveal = { line: number; column: number; length: number }
