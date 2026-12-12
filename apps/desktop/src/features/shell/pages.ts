import type { FullPageId } from './types'

const FULL_PAGES: ReadonlyArray<FullPageId> = ['inbox', 'schedules', 'skills', 'memory', 'plugins']

export const fullPageOfPath = (pathname: string): FullPageId | null =>
  FULL_PAGES.find((page) => pathname === `/${page}` || pathname.startsWith(`/${page}/`)) ?? null
