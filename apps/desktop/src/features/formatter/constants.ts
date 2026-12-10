import type { FormatterTool } from '@/lib/ipc'

// Each built-in formatter's language plugin and its tool id in the plugin catalog.
export const FORMATTER_CATALOG: Record<FormatterTool, { plugin: string; tool: string; name: string }> = {
  prettier: { plugin: 'typescript', tool: 'prettier', name: 'Prettier' },
  ruff: { plugin: 'python', tool: 'ruff', name: 'Ruff' },
  rustfmt: { plugin: 'rust', tool: 'rustfmt', name: 'rustfmt' },
  gofmt: { plugin: 'go', tool: 'gofmt', name: 'gofmt' },
  googleJavaFormat: { plugin: 'java', tool: 'google-java-format', name: 'google-java-format' },
  clangFormat: { plugin: 'cpp', tool: 'clang-format', name: 'clang-format' },
  csharpier: { plugin: 'csharp', tool: 'csharpier', name: 'CSharpier' },
  swiftFormat: { plugin: 'swift', tool: 'swift-format', name: 'swift-format' },
  ktlint: { plugin: 'kotlin', tool: 'ktlint', name: 'ktlint' },
  shfmt: { plugin: 'shell', tool: 'shfmt', name: 'shfmt' },
  rubocop: { plugin: 'ruby', tool: 'rubocop', name: 'RuboCop' },
  phpCsFixer: { plugin: 'php', tool: 'php-cs-fixer', name: 'PHP CS Fixer' },
  dartFormat: { plugin: 'dart', tool: 'dart-format', name: 'dart format' },
  stylua: { plugin: 'lua', tool: 'stylua', name: 'StyLua' },
  mixFormat: { plugin: 'elixir', tool: 'mix-format', name: 'mix format' },
  zigFmt: { plugin: 'zig', tool: 'zig-fmt', name: 'zig fmt' },
  scalafmt: { plugin: 'scala', tool: 'scalafmt', name: 'scalafmt' },
  ormolu: { plugin: 'haskell', tool: 'ormolu', name: 'Ormolu' },
  sqlFormatter: { plugin: 'sql', tool: 'sql-formatter', name: 'sql-formatter' },
  taplo: { plugin: 'toml', tool: 'taplo', name: 'Taplo' },
  terraformFmt: { plugin: 'terraform', tool: 'terraform-fmt', name: 'terraform fmt' }
}

export const FORMATTER_TOOLS = Object.keys(FORMATTER_CATALOG) as Array<FormatterTool>

// Each language plugin's formatter tool. Prettier is shared: every plugin listing it decides for its own file types.
export const PLUGIN_FORMATTERS: Record<string, string> = {
  ...Object.fromEntries(Object.values(FORMATTER_CATALOG).map(({ plugin, tool }) => [plugin, tool])),
  'html-css': 'prettier',
  json: 'prettier',
  yaml: 'prettier',
  markdown: 'prettier'
}
