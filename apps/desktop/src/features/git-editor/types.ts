import type { GitHistoryEntry, NoGitLines } from '@/lib/ipc'
import type { LineRange, Lines } from './lines'

type KnownText = { id: string; lines: Lines }

export type KnownBase = {
  type: 'known'
  root: string
  name: string
  headName: string
  commit: string | null
  head: KnownText | null
  // The same `lines` array as `head` when nothing is staged.
  index: KnownText | null
}

export type NoBaseReason = NoGitLines | 'remote' | 'failed'

export type FileBase = KnownBase | { type: 'none'; reason: NoBaseReason }

export type HistoryList = {
  // The file as it is called now, and the lines asked for as they were on screen, from 1.
  path: string
  lines: LineRange | null
  root: string
  entries: Array<GitHistoryEntry>
  hasMore: boolean
  isLoading: boolean
  error: string | null
}
