export const HOVER_DELAY_MS = 300

// Long enough that typing a word sends one change, short enough that errors follow the typing.
export const SYNC_DELAY_MS = 250

export const CLOSING_MS = 3000

// Looking through files closes one and opens the next, and starting a server again takes seconds.
export const RELEASE_MS = 30_000

// tsserver, JDT LS and rust-analyzer load the whole project on the first request, which takes seconds on a large one.
export const REQUEST_TIMEOUT_MS = 20_000

export const REQUEST_CANCELLED = -32800

// A server that learned something new while it worked gives up like this and wants the question again.
export const CONTENT_MODIFIED = -32801
export const SERVER_CANCELLED = -32802
export const ASK_AGAIN_MS = 1000
export const ASK_AGAIN_TIMES = 5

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
  { id: 'yaml/yaml-language-server', name: 'yaml-language-server', isMain: true },
  { id: 'dart/dart-analysis-server', name: 'Dart analysis server', isMain: true },
  { id: 'lua/lua-language-server', name: 'lua-language-server', isMain: true },
  { id: 'elixir/expert', name: 'Expert', isMain: true },
  { id: 'zig/zls', name: 'ZLS', isMain: true },
  { id: 'scala/metals', name: 'Metals', isMain: true },
  { id: 'haskell/hls', name: 'haskell-language-server', isMain: true },
  { id: 'sql/sqls', name: 'sqls', isMain: true },
  { id: 'toml/taplo', name: 'Taplo', isMain: true },
  { id: 'markdown/marksman', name: 'marksman', isMain: true },
  { id: 'terraform/terraform-ls', name: 'terraform-ls', isMain: true },
  { id: 'dockerfile/dockerfile-language-server', name: 'dockerfile-language-server', isMain: true }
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
  { id: 'php/phpstan', name: 'PHPStan' },
  { id: 'elixir/credo', name: 'Credo' },
  { id: 'terraform/tflint', name: 'TFLint' },
  { id: 'dockerfile/hadolint', name: 'hadolint' }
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
  yaml: 'yaml',
  dart: 'dart',
  lua: 'lua',
  elixir: 'elixir',
  zig: 'zig',
  scala: 'scala',
  haskell: 'haskell',
  lhaskell: 'haskell',
  sql: 'sql',
  toml: 'toml',
  markdown: 'markdown',
  terraform: 'terraform',
  'terraform-vars': 'terraform',
  dockerfile: 'dockerfile'
}

export const CODE_ACTION_KINDS = [
  '',
  'quickfix',
  'refactor',
  'refactor.extract',
  'refactor.inline',
  'refactor.rewrite',
  'source',
  'source.organizeImports',
  'source.fixAll'
] as const

// A save goes on without the server when it takes longer than this.
export const SAVE_ACTION_MS = 3000

export const SEMANTIC_TYPES = [
  'namespace',
  'type',
  'class',
  'enum',
  'interface',
  'struct',
  'typeParameter',
  'parameter',
  'variable',
  'property',
  'enumMember',
  'event',
  'function',
  'method',
  'macro',
  'keyword',
  'modifier',
  'comment',
  'string',
  'number',
  'regexp',
  'operator',
  'decorator'
] as const

export const SEMANTIC_MODIFIERS = [
  'declaration',
  'definition',
  'readonly',
  'static',
  'deprecated',
  'abstract',
  'async',
  'modification',
  'documentation',
  'defaultLibrary'
] as const

// Moving a file waits this long for what the servers want to change, a start of the server included.
export const MOVE_ASK_MS = 10_000
export const MOVE_POLL_MS = 100

// Started for a move when none runs. The others know the whole project only after minutes, or have no answer at all.
export const STARTED_FOR_MOVES = ['typescript/typescript-language-server']
