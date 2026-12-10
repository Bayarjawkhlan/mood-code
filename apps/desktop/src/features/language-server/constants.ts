export const HOVER_DELAY_MS = 300

// Long enough that typing a word sends one change, short enough that errors follow the typing.
export const SYNC_DELAY_MS = 250

// tsserver, JDT LS and rust-analyzer load the whole project on the first request, which takes seconds on a large one.
export const REQUEST_TIMEOUT_MS = 20_000

export const REQUEST_CANCELLED = -32800

// Every language server or linter that speaks LSP, keyed `plugin/server`. A `main` one answers hover and Go to
// Definition; the others only add diagnostics. `languages` limits a server to some of its plugin's language ids.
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
  { id: 'shell/bash-language-server', name: 'bash-language-server', isMain: true },
  {
    id: 'html-css/vscode-html-language-server',
    name: 'vscode-html-language-server',
    isMain: true,
    languages: ['html']
  },
  {
    id: 'html-css/vscode-css-language-server',
    name: 'vscode-css-language-server',
    isMain: true,
    languages: ['css', 'scss', 'less']
  },
  { id: 'json/vscode-json-language-server', name: 'vscode-json-language-server', isMain: true },
  { id: 'yaml/yaml-language-server', name: 'yaml-language-server', isMain: true }
] as const satisfies ReadonlyArray<{ id: string; name: string; isMain: boolean; languages?: ReadonlyArray<string> }>

// Servers that run from another tool's download: the plugin's installed tools list the tool, not the server.
export const SERVER_TOOLS: Record<string, string> = {
  'html-css/vscode-html-language-server': 'vscode-langservers',
  'html-css/vscode-css-language-server': 'vscode-langservers'
}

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
  shellscript: 'shell',
  html: 'html-css',
  css: 'html-css',
  scss: 'html-css',
  less: 'html-css',
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml'
}
