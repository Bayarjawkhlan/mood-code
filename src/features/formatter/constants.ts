import { version as prettierVersion } from 'prettier/package.json'

import type { FormatterTool } from '@/lib/ipc'

export const FORMATTER_TOOLS = [
  'prettier',
  'ruff',
  'rustfmt',
  'gofmt',
  'googleJavaFormat',
  'clangFormat',
  'csharpier',
  'swiftFormat',
  'ktlint',
  'shfmt'
] as const satisfies ReadonlyArray<FormatterTool>

type FormatterInfo = {
  name: string
  language: string
  files: string
  install: { command: string; note: string } | null
}

export const FORMATTERS: Record<FormatterTool, FormatterInfo> = {
  prettier: {
    name: 'Prettier',
    language: 'Web',
    files: 'JS, TS, JSX, TSX, CSS, SCSS, Less, HTML, JSON, YAML, Markdown',
    install: null
  },
  ruff: { name: 'Ruff', language: 'Python', files: '.py, .pyi', install: null },
  rustfmt: {
    name: 'rustfmt',
    language: 'Rust',
    files: '.rs',
    install: { command: 'rustup component add rustfmt', note: 'Needs Rust from rustup.rs.' }
  },
  gofmt: {
    name: 'gofmt',
    language: 'Go',
    files: '.go',
    install: { command: 'brew install go', note: 'Comes with Go.' }
  },
  googleJavaFormat: { name: 'google-java-format', language: 'Java', files: '.java', install: null },
  clangFormat: { name: 'clang-format', language: 'C and C++', files: '.c, .h, .cpp, .hpp, .cc', install: null },
  csharpier: {
    name: 'CSharpier',
    language: 'C#',
    files: '.cs',
    install: { command: 'dotnet tool install -g csharpier', note: 'Needs the .NET SDK.' }
  },
  swiftFormat: {
    name: 'swift-format',
    language: 'Swift',
    files: '.swift',
    install: { command: 'brew install swift-format', note: 'Xcode 16 or later also includes it.' }
  },
  ktlint: {
    name: 'ktlint',
    language: 'Kotlin',
    files: '.kt, .kts',
    install: { command: 'brew install ktlint', note: 'Needs Java; Homebrew installs it with ktlint.' }
  },
  shfmt: { name: 'shfmt', language: 'Shell', files: '.sh, .bash, .bats', install: null }
}

export const BUNDLED_PRETTIER_VERSION = prettierVersion
