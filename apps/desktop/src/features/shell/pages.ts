import { PAGES } from './constants'
import type { FullPageId } from './types'

export const fullPageOfPath = (pathname: string): FullPageId | null => {
  for (const page of PAGES) {
    if (page.path !== null && (pathname === page.path || pathname.startsWith(`${page.path}/`))) return page.id
  }
  return null
}
