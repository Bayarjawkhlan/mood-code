import type { DiffFilesStart } from '@/features/settings/types'

const LONG_LINES = 500

const LOCK_FILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'bun.lockb',
  'packages.lock.json',
  'package.resolved',
  'gradle.lockfile',
  'go.sum',
  'go.work.sum'
])

export const hasGeneratedName = (path: string) => {
  const name = (path.split(/[/\\]/).at(-1) ?? path).toLowerCase()
  return (
    LOCK_FILES.has(name) || name.endsWith('.lock') || /\.min\.(?:js|mjs|cjs|css)$|\.(?:js|mjs|cjs|css)\.map$/.test(name)
  )
}

// 'ask' is only for .gitattributes to say.
export const startsClosed = (mode: DiffFilesStart, path: string, lines: number): boolean | 'ask' => {
  if (mode !== 'generated') return mode === 'closed'
  return hasGeneratedName(path) || lines > LONG_LINES || 'ask'
}
