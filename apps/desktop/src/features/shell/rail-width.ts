export const RAIL_WIDTH = { min: 200, max: 480, default: 260 } as const

export const RAIL_WIDTH_STEP = 10

export const clampRailWidth = (width: number) => Math.round(Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, width)))

export const parseRailWidth = (raw: unknown) =>
  typeof raw === 'number' && Number.isFinite(raw) ? clampRailWidth(raw) : RAIL_WIDTH.default

// The page's own minimum wins over the saved width; in a window too narrow for both, the rail stops at its minimum.
export const railWidthLimit = (available: number, pageMin: number) =>
  Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, available - pageMin))

const HANDLE = 1

// The `minSize` of the root route's panels; the Automations and Memory pages have a list beside theirs.
export const PAGE_MIN = { workbench: 360, threads: 320, editor: 280, rightSidebar: 260, list: 220 } as const

type PagePanels = { hasList: boolean; hasThreads: boolean; hasEditor: boolean; hasRightSidebar: boolean }

export const pageMinWidth = ({ hasList, hasThreads, hasEditor, hasRightSidebar }: PagePanels) => {
  const main = hasThreads && hasEditor ? PAGE_MIN.threads + HANDLE + PAGE_MIN.editor : PAGE_MIN.workbench
  const list = hasList ? PAGE_MIN.list + HANDLE : 0
  return main + list + (hasRightSidebar ? HANDLE + PAGE_MIN.rightSidebar : 0)
}
