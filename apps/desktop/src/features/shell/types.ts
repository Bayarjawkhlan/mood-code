import type { PAGES } from './constants'

export type PageId = (typeof PAGES)[number]['id']

export type FullPageId = Exclude<PageId, 'workspace'>
