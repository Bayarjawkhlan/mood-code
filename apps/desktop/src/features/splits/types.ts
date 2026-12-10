import type { Box, DropSide } from '@/lib/drop-zones'

// `size` is the split's share of the thread area, in percent.
export type Split = { id: string; threadId: string; subId: string | null; size: number }

export type ThreadDropTarget =
  | { kind: 'show' }
  | { kind: 'split'; index: number }
  | { kind: 'new'; index: number; side: DropSide }

export type ThreadDrag = { title: string; x: number; y: number; overlay: Box | null }
