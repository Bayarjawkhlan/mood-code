import type { PageReport } from './page-message'

const CUT_SHARE = 0.7
const MIN_CUT_PX = 200
const UNKNOWN_PX = 240
const SLACK_PX = 2

const MIN_GAP_MS = 200
const WINDOW_MS = 10_000
const MAX_IN_WINDOW = 5
const MAX_CHANGES = 20

export type PageSize = {
  // Measured with the frame at the cut height, so it never depends on what was measured before.
  content: number | null
  isExpanded: boolean
  full: number
  isSettled: boolean
  // The page grows with its window, so no frame is ever tall enough; it scrolls inside instead.
  isWindowed: boolean
}

export const cutHeight = (threadHeight: number) => Math.max(MIN_CUT_PX, Math.round(threadHeight * CUT_SHARE))

export const startSize = (content: number | null): PageSize => ({
  content,
  isExpanded: false,
  full: 0,
  isSettled: true,
  isWindowed: false
})

export const expand = (size: PageSize): PageSize => ({
  ...size,
  isExpanded: true,
  full: size.content ?? 0,
  isSettled: false
})

export const collapse = (size: PageSize): PageSize => ({ ...size, isExpanded: false })

export const withReport = (
  size: PageSize,
  { height, view }: Pick<PageReport, 'height' | 'view'>,
  cut: number
): PageSize => {
  const expected = frameHeight(size, cut)
  // Measured in a window the frame no longer has; another report is on its way.
  if (Math.abs(view - expected) > 1) return size
  if (!size.isExpanded) return size.content === height ? size : { ...size, content: height }
  if (size.isWindowed) return size
  if (height <= view + SLACK_PX) {
    const full = height < view - SLACK_PX ? height : size.full
    return full === size.full && size.isSettled ? size : { ...size, full, isSettled: true }
  }
  return size.isSettled ? { ...size, full: height, isSettled: false } : { ...size, isWindowed: true }
}

const frameHeight = ({ isExpanded, isWindowed, full }: PageSize, cut: number) =>
  isExpanded && !isWindowed ? full : cut

export const pageBox = (size: PageSize, cut: number) => {
  const frame = frameHeight(size, cut)
  return {
    frame,
    box: size.isExpanded ? frame : Math.min(size.content ?? UNKNOWN_PX, cut),
    isTaller: size.content !== null && size.content > cut + SLACK_PX,
    canScroll: size.isExpanded && size.isWindowed
  }
}

// How long the next change of height has to wait, or null when the page has had all of them.
export const waitBefore = (changes: ReadonlyArray<number>, lastReadAt: number, now: number) => {
  if (changes.length >= MAX_CHANGES) return null
  const oldest = changes.at(-MAX_IN_WINDOW)
  return Math.max(0, lastReadAt + MIN_GAP_MS - now, oldest === undefined ? 0 : oldest + WINDOW_MS - now)
}
