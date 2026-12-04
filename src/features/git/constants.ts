import type { OpenTarget } from '@/lib/ipc'

import type { GitChange } from './types'

export const CHANGE_TEXT: Record<GitChange, string> = {
  modified: 'text-git-modified',
  added: 'text-git-added',
  untracked: 'text-git-added',
  renamed: 'text-git-added',
  deleted: 'text-git-deleted',
  ignored: 'text-muted-foreground'
}

export const OPEN_TARGET_LABELS: Record<OpenTarget, string> = {
  finder: 'Finder',
  cursor: 'Cursor',
  vscode: 'VS Code',
  terminal: 'Terminal'
}
