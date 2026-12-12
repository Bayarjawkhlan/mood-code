import type { FullPageId } from '@/features/shell/types'

export type PageTabId = Exclude<FullPageId, 'inbox' | 'bot'>
