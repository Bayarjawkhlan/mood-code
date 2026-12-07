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
