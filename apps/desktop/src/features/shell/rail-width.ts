import type { FullPageId } from './types'

export const RAIL_WIDTH = { min: 200, max: 480, default: 260 } as const

export const RAIL_WIDTH_STEP = 10

export const clampRailWidth = (width: number) => Math.round(Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, width)))

export const parseRailWidth = (raw: unknown) =>
  typeof raw === 'number' && Number.isFinite(raw) ? clampRailWidth(raw) : RAIL_WIDTH.default

// The page's own minimum wins over the saved width; in a window too narrow for both, the rail stops at its minimum.
export const railWidthLimit = (available: number, pageMin: number) =>
  Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, available - pageMin))

const HANDLE = 1

// The `minSize` of the root route's panels.
export const PAGE_MIN = { workbench: 360, threads: 320, editor: 280, rightSidebar: 260 } as const

// The column a full page keeps beside its main part.
const SIDE_COLUMN: Partial<Record<FullPageId, number>> = {
  inbox: 320,
  schedules: 220,
  memory: 220,
  settings: 224,
  bot: 240,
  jobs: 340
}

export const fullPageMinWidth = (page: FullPageId) => PAGE_MIN.workbench + (SIDE_COLUMN[page] ?? 0)

type Panels = { hasThreads: boolean; hasEditor: boolean; hasRightSidebar: boolean }

export const workbenchMinWidth = ({ hasThreads, hasEditor, hasRightSidebar }: Panels) =>
  (hasThreads && hasEditor ? PAGE_MIN.threads + HANDLE + PAGE_MIN.editor : PAGE_MIN.workbench) +
  (hasRightSidebar ? HANDLE + PAGE_MIN.rightSidebar : 0)
