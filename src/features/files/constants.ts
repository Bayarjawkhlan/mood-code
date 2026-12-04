import type { GitChange } from '@/features/git/types'

export const ROW_HEIGHT = 22
export const ROW_PADDING = 4
export const INDENT = 8
export const TWISTIE_WIDTH = 16
export const MAX_STICKY_ROWS = 5
export const STICKY_MAX_SHARE = 0.4
export const OVERSCAN_ROWS = 10

export const GIT_CHANGE_STYLES: Record<GitChange, { text: string; dot: string; letter: string }> = {
  modified: { text: 'text-[#e5c07b]', dot: 'bg-[#e5c07b]', letter: 'M' },
  added: { text: 'text-[#89ca78]', dot: 'bg-[#89ca78]', letter: 'A' },
  untracked: { text: 'text-[#89ca78]', dot: 'bg-[#89ca78]', letter: 'U' },
  renamed: { text: 'text-[#89ca78]', dot: 'bg-[#89ca78]', letter: 'R' },
  deleted: { text: 'text-[#ef596f]', dot: 'bg-[#ef596f]', letter: 'D' },
  ignored: { text: 'text-[#5c6370]', dot: 'bg-[#5c6370]', letter: '' }
}

export const FOLDER_CHANGE_PRIORITY: Record<GitChange, number> = {
  modified: 4,
  deleted: 3,
  added: 2,
  renamed: 2,
  untracked: 1,
  ignored: 0
}
