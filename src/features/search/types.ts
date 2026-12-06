import type { SEARCH_TOGGLES } from './constants'

export type SearchToggleId = (typeof SEARCH_TOGGLES)[number]['id']

export type SearchOptions = Record<SearchToggleId, boolean>

export type SearchStatus = 'idle' | 'searching' | 'done' | 'error'
