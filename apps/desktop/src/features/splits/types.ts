import type { Box, DropSide } from '@/lib/drop-zones'

// `size` is the split's share of the thread area, in percent. A split showing a page has an empty `threadId`.
export type Split = { id: string; threadId: string; subId: string | null; size: number; page?: SplitPage }

export type SplitPage = { kind: 'inbox' } | { kind: 'schedules' } | { kind: 'schedule'; scheduleId: string }

export type ThreadDropTarget =
  | { kind: 'show' }
  | { kind: 'split'; index: number }
  | { kind: 'new'; index: number; side: DropSide }

export type ThreadDrag = { title: string; x: number; y: number; overlay: Box | null }
