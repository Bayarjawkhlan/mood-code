import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { PluginNeeds, PluginRole } from '@/lib/ipc'

export const PLUGIN_TABS = [
  { id: 'all', label: msg`All` },
  { id: 'installed', label: msg`Installed` },
  { id: 'notInstalled', label: msg`Not installed` }
] as const

export const PLUGIN_CATEGORIES = [
  { id: 'languages', label: msg`Languages` },
  { id: 'iconThemes', label: msg`Icon themes` },
  { id: 'custom', label: msg`Custom` }
] as const

export const ROLE_LABELS: Record<PluginRole, MessageDescriptor> = {
  formatter: msg`Formatter`,
  languageServer: msg`Language server`,
  linter: msg`Linter`,
  icons: msg`Icons`
}

export const ROLE_TAGS: Record<PluginRole, MessageDescriptor> = {
  formatter: msg({ message: 'Fmt', comment: 'Short tag for a formatter' }),
  languageServer: msg({ message: 'LSP', comment: 'Short tag for a language server' }),
  linter: msg({ message: 'Lint', comment: 'Short tag for a linter' }),
  icons: msg({ message: 'Icons', comment: 'Short tag for an icon theme' })
}

// The language or app a toolchain tool needs, and how to get it.
export const NEEDS: Record<PluginNeeds, { name: string; command: string | null; url: string }> = {
  go: { name: 'Go', command: 'brew install go', url: 'https://go.dev/dl/' },
  rust: {
    name: 'Rust',
    command: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh",
    url: 'https://rustup.rs'
  },
  jdk: { name: 'Java (JDK)', command: 'brew install --cask temurin@21', url: 'https://adoptium.net' },
  jdk21: { name: 'Java 21+ (JDK)', command: 'brew install --cask temurin@21', url: 'https://adoptium.net' },
  dotnet: { name: '.NET SDK', command: 'brew install --cask dotnet-sdk', url: 'https://dotnet.microsoft.com/download' },
  ruby: { name: 'Ruby', command: 'brew install ruby', url: 'https://www.ruby-lang.org/en/downloads/' },
  php: { name: 'PHP', command: 'brew install php', url: 'https://www.php.net/downloads' },
  node: { name: 'Node.js', command: 'brew install node', url: 'https://nodejs.org' },
  xcode: { name: 'Xcode', command: 'xcode-select --install', url: 'https://developer.apple.com/xcode/' },
  dart: { name: 'Dart SDK', command: 'brew install dart-sdk', url: 'https://dart.dev/get-dart' },
  elixir: { name: 'Elixir', command: 'brew install elixir', url: 'https://elixir-lang.org/install.html' },
  zig: { name: 'Zig', command: 'brew install zig', url: 'https://ziglang.org/download/' },
  coursier: {
    name: 'Coursier',
    command: 'brew install coursier',
    url: 'https://get-coursier.io/docs/cli-installation'
  },
  ghcup: {
    name: 'GHCup',
    command: "curl --proto '=https' --tlsv1.2 -sSf https://get-ghcup.haskell.org | sh",
    url: 'https://www.haskell.org/ghcup/'
  },
  terraform: {
    name: 'Terraform',
    command: 'brew tap hashicorp/tap && brew install hashicorp/tap/terraform',
    url: 'https://developer.hashicorp.com/terraform/install'
  }
}

export const DESCRIPTIONS: Record<string, MessageDescriptor> = {
  typescript: msg`Formatting, type errors, hovers and Go to Definition for TypeScript and JavaScript.`,
  python: msg`Ruff formats and lints; pyright checks types and finds definitions.`,
  go: msg`gofmt, gopls for errors and definitions, and golangci-lint on save.`,
  rust: msg`rustfmt, rust-analyzer for errors and definitions, and clippy warnings.`,
  java: msg`google-java-format and the Eclipse language server.`,
  kotlin: msg`ktlint formats and lints; JetBrains’ Kotlin LSP for errors and definitions.`,
  cpp: msg`clang-format, and clangd with clang-tidy checks.`,
  csharp: msg`CSharpier and csharp-ls, installed with dotnet.`,
  swift: msg`swift-format and sourcekit-lsp from Xcode, and SwiftLint on save.`,
  ruby: msg`RuboCop formats and lints; ruby-lsp for errors and definitions.`,
  php: msg`PHP CS Fixer, Intelephense, and PHPStan on save.`,
  shell: msg`shfmt, bash-language-server and ShellCheck.`,
  dart: msg`dart format and the Dart analysis server, both from your Dart or Flutter SDK.`,
  lua: msg`StyLua, and lua-language-server for errors, hovers and completions.`,
  elixir: msg`mix format, the Expert language server, and Credo on save when the project uses it.`,
  zig: msg`zig fmt from your Zig install, and ZLS for errors and hovers.`,
  scala: msg`scalafmt, and Metals installed with Coursier.`,
  haskell: msg`Ormolu, and haskell-language-server installed with GHCup.`,
  sql: msg`sql-formatter, and sqls for completions.`,
  'html-css': msg`Prettier, and the HTML and CSS language servers for errors, hovers and completions.`,
  json: msg`Prettier, and the JSON language server with schemas for common config files.`,
  yaml: msg`Prettier, and yaml-language-server with schemas for GitHub workflows, Compose and more.`,
  toml: msg`Taplo, for formatting, errors and hovers.`,
  markdown: msg`Prettier, and marksman for links, headings and Go to Definition.`,
  terraform: msg`terraform fmt, terraform-ls for errors and hovers, and TFLint on save.`,
  dockerfile: msg`dockerfile-language-server for errors and hovers, and hadolint on save.`,
  'catppuccin-icons': msg`Soft pastel file and folder icons, Mocha on dark themes and Latte on light ones.`,
  symbols: msg`A small, quiet set of file and folder icons.`,
  'vscode-icons': msg`The long-standing VS Code icon set, with icons for almost every file type.`,
  seti: msg`The classic Seti UI icons.`
}

// Material icon names used as each language's logo.
export const LOGOS: Record<string, string> = {
  typescript: 'typescript',
  python: 'python',
  go: 'go',
  rust: 'rust',
  java: 'java',
  kotlin: 'kotlin',
  cpp: 'cpp',
  csharp: 'csharp',
  swift: 'swift',
  ruby: 'ruby',
  php: 'php',
  shell: 'console',
  dart: 'dart',
  lua: 'lua',
  elixir: 'elixir',
  zig: 'zig',
  scala: 'scala',
  haskell: 'haskell',
  sql: 'database',
  'html-css': 'html',
  json: 'json',
  yaml: 'yaml',
  toml: 'toml',
  markdown: 'markdown',
  terraform: 'terraform',
  dockerfile: 'docker'
}

export const MATERIAL_ICON_THEME = 'material'

export const SUGGESTION_LIMIT = 4
