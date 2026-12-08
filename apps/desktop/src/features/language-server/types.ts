import type { LspServerInfo } from '@/lib/ipc'

// The few Language Server Protocol shapes the editor reads. `character` counts UTF-16 code units, as CodeMirror does.
export type LspPosition = { line: number; character: number }

export type LspRange = { start: LspPosition; end: LspPosition }

export type LspDiagnostic = {
  range: LspRange
  severity?: number
  code?: number | string
  source?: string
  message: string
  tags?: Array<number>
}

export type LspLocation = { uri: string; range: LspRange }

export type LspLocationLink = {
  targetUri: string
  targetRange: LspRange
  targetSelectionRange: LspRange
}

export type LspMarkedString = string | { language: string; value: string }

export type LspHover = {
  contents: { kind: string; value: string } | LspMarkedString | Array<LspMarkedString>
  range?: LspRange
}

export type Severity = 'error' | 'warning' | 'info' | 'hint'

// Offsets into the document as it is now; `code` is shown as "(ts 2551)".
export type EditorDiagnostic = {
  from: number
  to: number
  severity: Severity
  message: string
  code: string | null
  unnecessary: boolean
  deprecated: boolean
}

export type HoverContent = { signature: { code: string; language: string } | null; docs: string }

export type DefinitionTarget = { path: string; range: LspRange }

type DownloadState = { name: string; downloaded: number; total: number }

export type ServerState =
  | { kind: 'starting'; download: DownloadState | null }
  | { kind: 'running'; info: LspServerInfo }
  | { kind: 'noNode' }
  | { kind: 'failed'; message: string }
