import type { UpdateInfo } from '@/lib/ipc'

export type UpdateStep = 'check' | 'download' | 'install'

export type UpdateStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'upToDate'; checkedAt: number }
  | { kind: 'available'; update: UpdateInfo }
  | { kind: 'downloading'; update: UpdateInfo; downloaded: number; total: number | null }
  | { kind: 'ready'; update: UpdateInfo }
  | { kind: 'installing'; update: UpdateInfo }
  // `update` is null when the check itself failed.
  | { kind: 'error'; message: string; step: UpdateStep; update: UpdateInfo | null }
