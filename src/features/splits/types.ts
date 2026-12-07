import type { Box, DropSide } from '@/lib/drop-zones'

// `size` is the split's share of the session area, in percent. A split showing a page has an empty `sessionId`.
export type Split = { id: string; sessionId: string; subId: string | null; size: number; page?: SplitPage }

export type SplitPage = { kind: 'schedules' } | { kind: 'schedule'; scheduleId: string }

export type SessionDropTarget =
  | { kind: 'show' }
  | { kind: 'split'; index: number }
  | { kind: 'new'; index: number; side: DropSide }

export type SessionDrag = { title: string; x: number; y: number; overlay: Box | null }
