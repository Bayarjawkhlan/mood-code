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
  data?: unknown
}

export type LspLocation = { uri: string; range: LspRange }

export type LspLocationLink = {
  targetUri: string
  targetRange: LspRange
  targetSelectionRange: LspRange
}

// Two answers to `textDocument/documentSymbol`: a tree, or from older servers a flat list with locations.
export type LspDocumentSymbol = {
  name: string
  kind: number
  range: LspRange
  selectionRange: LspRange
  children?: Array<LspDocumentSymbol>
}

export type LspSymbolInformation = {
  name: string
  kind: number
  containerName?: string
  // Some servers leave the range out of `workspace/symbol` until the symbol is resolved.
  location: { uri: string; range?: LspRange }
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
  // As the server sent it, to be handed back when it is asked for a fix. Its range is that of the text back then.
  sent: LspDiagnostic
}

export type HoverContent = { signature: { code: string; language: string } | null; docs: string }

export type DefinitionTarget = { path: string; range: LspRange }

type DownloadState = { name: string; downloaded: number; total: number }

export type ServerState =
  | { kind: 'starting'; download: DownloadState | null }
  | { kind: 'running'; info: LspServerInfo }
  | { kind: 'noNode' }
  | { kind: 'failed'; message: string }

export type LspMarkup = string | { kind: string; value: string }

export type LspTextEdit = { range: LspRange; newText: string }

type LspEditRange = LspRange | { insert: LspRange; replace: LspRange }

export type LspCompletionItem = {
  label: string
  labelDetails?: { detail?: string; description?: string }
  kind?: number
  detail?: string
  documentation?: LspMarkup
  sortText?: string
  filterText?: string
  insertText?: string
  insertTextFormat?: number
  textEdit?: { range: LspRange; newText: string } | { insert: LspRange; replace: LspRange; newText: string }
  textEditText?: string
  additionalTextEdits?: Array<LspTextEdit>
  data?: unknown
}

export type LspCompletionList = {
  isIncomplete: boolean
  items: Array<LspCompletionItem>
  itemDefaults?: { editRange?: LspEditRange; insertTextFormat?: number; data?: unknown }
}

export type LspCompletionContext = { triggerKind: 1 | 2 | 3; triggerCharacter?: string }

export type LspSignatureHelp = {
  signatures: Array<{
    label: string
    documentation?: LspMarkup
    parameters?: Array<{ label: string | [number, number]; documentation?: LspMarkup }>
    activeParameter?: number | null
  }>
  activeSignature?: number
  activeParameter?: number | null
}

export type SignatureHint = {
  label: string
  active: { from: number; to: number } | null
  docs: string
  index: number
  count: number
}

// A tab stop in a snippet's text; `seq` 0 is where the cursor ends.
export type SnippetStop = { seq: number; from: number; to: number }

type LspFileOptions = { overwrite?: boolean; ignoreIfExists?: boolean; ignoreIfNotExists?: boolean }

export type LspFileEdit =
  | { kind: 'create'; uri: string; options?: LspFileOptions }
  | { kind: 'rename'; oldUri: string; newUri: string; options?: LspFileOptions }
  | { kind: 'delete'; uri: string; options?: LspFileOptions }

type LspDocumentEdit = { textDocument: { uri: string; version?: number | null }; edits: Array<LspTextEdit> }

export type LspWorkspaceEdit = {
  changes?: Record<string, Array<LspTextEdit>>
  documentChanges?: Array<LspDocumentEdit | LspFileEdit>
}

export type LspCommand = { title: string; command: string; arguments?: Array<unknown> }

export type LspCodeAction = {
  title: string
  kind?: string
  diagnostics?: Array<LspDiagnostic>
  isPreferred?: boolean
  disabled?: { reason: string }
  edit?: LspWorkspaceEdit
  command?: LspCommand
  data?: unknown
}

// `placeholder` missing means the name is the text at the range.
export type LspPrepareRename = LspRange | { range: LspRange; placeholder: string } | { defaultBehavior: boolean } | null

export type LspDocumentHighlight = { range: LspRange; kind?: number }

export type LspInlayHint = {
  position: LspPosition
  label: string | Array<{ value: string }>
  kind?: number
  paddingLeft?: boolean
  paddingRight?: boolean
}

export type LspSemanticTokens = { data: Array<number> }

export type LspSemanticLegend = { tokenTypes: Array<string>; tokenModifiers: Array<string> }

export type FileOperationFilter = {
  scheme?: string
  pattern: { glob: string; matches?: 'file' | 'folder'; options?: { ignoreCase?: boolean } }
}
