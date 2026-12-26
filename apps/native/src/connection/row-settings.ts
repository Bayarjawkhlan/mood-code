export const ROW_PARTS = ['project', 'environment', 'age', 'branch', 'preview', 'agent'] as const

export type RowPart = (typeof ROW_PARTS)[number]

export type TitleLines = 1 | 2

export const SWIPE_ACTIONS = ['settle', 'snooze', 'read', 'pin'] as const

export type SwipeAction = (typeof SWIPE_ACTIONS)[number]

// A snooze needs a time from a menu, which a full swipe cannot open.
export const FULL_SWIPES = ['settle', 'read', 'pin', 'none'] as const

export type FullSwipe = (typeof FULL_SWIPES)[number]

export type RowSettings = {
  rowParts: RowPart[]
  titleLines: TitleLines
  swipeFirst: SwipeAction
  swipeSecond: SwipeAction
  swipeFull: FullSwipe
}

export const DEFAULT_ROW_SETTINGS: RowSettings = {
  rowParts: ['project', 'environment', 'age', 'preview', 'agent'],
  titleLines: 2,
  swipeFirst: 'settle',
  swipeSecond: 'snooze',
  swipeFull: 'settle'
}

function known<T>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((option) => option === value) ?? fallback
}

// What another version of the app saved can hold values this one does not have.
export function knownRowSettings(saved: Partial<Record<keyof RowSettings, unknown>>): RowSettings {
  const { rowParts, titleLines } = saved
  const swipeFirst = known(SWIPE_ACTIONS, saved.swipeFirst, DEFAULT_ROW_SETTINGS.swipeFirst)
  const wanted = known(SWIPE_ACTIONS, saved.swipeSecond, DEFAULT_ROW_SETTINGS.swipeSecond)
  const swipeSecond = wanted === swipeFirst ? (SWIPE_ACTIONS.find((action) => action !== swipeFirst) ?? wanted) : wanted
  return {
    rowParts: Array.isArray(rowParts)
      ? ROW_PARTS.filter((part) => rowParts.includes(part))
      : DEFAULT_ROW_SETTINGS.rowParts,
    titleLines: titleLines === 1 ? 1 : 2,
    swipeFirst,
    swipeSecond,
    swipeFull: known(FULL_SWIPES, saved.swipeFull, DEFAULT_ROW_SETTINGS.swipeFull)
  }
}
