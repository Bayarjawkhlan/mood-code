export const HOVER_DELAY_MS = 300

// Long enough that typing a word sends one change, short enough that errors follow the typing.
export const SYNC_DELAY_MS = 250

// tsserver, JDT LS and rust-analyzer load the whole project on the first request, which takes seconds on a large one.
export const REQUEST_TIMEOUT_MS = 20_000

export const REQUEST_CANCELLED = -32800

// Every language server or linter that speaks LSP, keyed `plugin/tool`. A `main` one answers hover and Go to
// Definition; the others only add diagnostics.
export const SERVERS = [
  { id: 'typescript/typescript-language-server', name: 'typescript-language-server', isMain: true },
  { id: 'typescript/eslint', name: 'ESLint', isMain: false },
  { id: 'python/pyright', name: 'pyright', isMain: true },
  { id: 'python/ruff', name: 'Ruff', isMain: false },
  { id: 'go/gopls', name: 'gopls', isMain: true },
  { id: 'rust/rust-analyzer', name: 'rust-analyzer', isMain: true },
  { id: 'java/jdtls', name: 'Eclipse JDT LS', isMain: true },
  { id: 'kotlin/kotlin-lsp', name: 'Kotlin LSP', isMain: true },
  { id: 'cpp/clangd', name: 'clangd', isMain: true },
  { id: 'csharp/csharp-ls', name: 'csharp-ls', isMain: true },
  { id: 'swift/sourcekit-lsp', name: 'sourcekit-lsp', isMain: true },
  { id: 'ruby/ruby-lsp', name: 'ruby-lsp', isMain: true },
  { id: 'php/intelephense', name: 'Intelephense', isMain: true },
  { id: 'shell/bash-language-server', name: 'bash-language-server', isMain: true }
] as const

// Linters without a language server; Mood Code runs them on save and reads their JSON report.
export const SAVE_LINTERS = [
  { id: 'go/golangci-lint', name: 'golangci-lint' },
  { id: 'kotlin/ktlint', name: 'ktlint' },
  { id: 'swift/swiftlint', name: 'SwiftLint' },
  { id: 'php/phpstan', name: 'PHPStan' }
] as const

export const LANGUAGE_PLUGINS: Record<string, string> = {
  typescript: 'typescript',
  typescriptreact: 'typescript',
  javascript: 'typescript',
  javascriptreact: 'typescript',
  python: 'python',
  go: 'go',
  rust: 'rust',
  java: 'java',
  kotlin: 'kotlin',
  c: 'cpp',
  cpp: 'cpp',
  csharp: 'csharp',
  swift: 'swift',
  ruby: 'ruby',
  php: 'php',
  shellscript: 'shell'
}
