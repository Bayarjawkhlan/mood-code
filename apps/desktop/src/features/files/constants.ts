import type { GitChange } from '@/features/git/types'

export const ROW_HEIGHT = 22
export const ROW_PADDING = 4
export const INDENT = 8
export const TWISTIE_WIDTH = 16
export const MAX_STICKY_ROWS = 5
export const STICKY_MAX_SHARE = 0.4
export const OVERSCAN_ROWS = 10

export const GIT_CHANGE_STYLES: Record<GitChange, { text: string; dot: string; letter: string }> = {
  modified: { text: 'text-git-modified', dot: 'bg-git-modified', letter: 'M' },
  added: { text: 'text-git-added', dot: 'bg-git-added', letter: 'A' },
  untracked: { text: 'text-git-added', dot: 'bg-git-added', letter: 'U' },
  renamed: { text: 'text-git-added', dot: 'bg-git-added', letter: 'R' },
  deleted: { text: 'text-git-deleted', dot: 'bg-git-deleted', letter: 'D' },
  ignored: { text: 'text-git-ignored', dot: 'bg-git-ignored', letter: '' }
}

export const FOLDER_CHANGE_PRIORITY: Record<GitChange, number> = {
  modified: 4,
  deleted: 3,
  added: 2,
  renamed: 2,
  untracked: 1,
  ignored: 0
}

export const REVEAL_TIMEOUT_MS = 3000

// VS Code language ids by extension, for icon themes that map languages rather than extensions.
export const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  json: 'json',
  jsonc: 'jsonc',
  md: 'markdown',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  swift: 'swift',
  rb: 'ruby',
  php: 'php',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  sql: 'sql',
  lua: 'lua',
  dart: 'dart',
  ex: 'elixir',
  exs: 'elixir',
  zig: 'zig',
  scala: 'scala',
  hs: 'haskell',
  tf: 'terraform',
  vue: 'vue',
  svelte: 'svelte',
  graphql: 'graphql',
  dockerfile: 'dockerfile',
  makefile: 'makefile'
}
