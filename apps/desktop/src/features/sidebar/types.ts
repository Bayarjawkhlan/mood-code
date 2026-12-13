import type { NAV_ITEMS } from './constants'

export type NavItemId = (typeof NAV_ITEMS)[number]['id']

export type SidebarItemPref = { id: NavItemId; pinned: boolean }
