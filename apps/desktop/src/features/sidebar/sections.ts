import type { RingState } from '@/components/status-ring'
import { SECTION_ROWS } from './constants'

type RowRules<T> = {
  isFolded: boolean
  showsAll: boolean
  // Has a tab at the top of the window.
  isOpened: (row: T) => boolean
  needsYou: (row: T) => boolean
}

export const sectionRows = <T>(rows: ReadonlyArray<T>, { isFolded, showsAll, isOpened, needsYou }: RowRules<T>) => {
  if (isFolded) return { shown: rows.filter(isOpened), more: 0 }
  if (showsAll) return { shown: rows, more: 0 }
  const shown = rows.filter((row, index) => index < SECTION_ROWS || isOpened(row) || needsYou(row))
  return { shown, more: rows.length - shown.length }
}

const URGENT = ['needsYou', 'working'] as const

export const urgentRing = (rings: ReadonlyArray<RingState>) => URGENT.find((ring) => rings.includes(ring)) ?? null
