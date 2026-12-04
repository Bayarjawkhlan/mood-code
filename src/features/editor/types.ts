export type FileTab = { kind: 'file'; id: string; path: string; name: string }

export type DiffTab = { kind: 'diff'; id: string; path: string; name: string; root: string; relativePath: string }

export type EditorTab = FileTab | DiffTab

export type DiffMode = 'split' | 'inline'
