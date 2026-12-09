import type { PAGES } from './constants'

export type PageId = (typeof PAGES)[number]['id']

export type WorkspacePageId = Extract<PageId, 'workspace' | 'inbox'>

export type FullPageId = Exclude<PageId, WorkspacePageId>

export type ToggleSpot = 'rightSidebar' | 'editor' | 'bottomPanel' | 'topStrip'
