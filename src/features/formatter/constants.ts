import type { FormatterKind, FormatterTool } from '@/lib/ipc'

export const FORMATTER_NAMES: Record<FormatterKind, string> = {
  projectPrettier: 'Prettier',
  projectBiome: 'Biome',
  bundledPrettier: 'Prettier',
  rustfmt: 'rustfmt',
  gofmt: 'gofmt',
  ruff: 'Ruff',
  none: 'No formatter'
}

export const INSTALLERS: Record<FormatterTool, { name: string; command: string }> = {
  ruff: { name: 'Ruff', command: 'curl -LsSf https://astral.sh/ruff/install.sh | sh' },
  rustfmt: { name: 'rustfmt', command: 'rustup component add rustfmt' },
  gofmt: { name: 'Go', command: 'brew install go' }
}

export const INSTALL_LOG_LINES = 200
