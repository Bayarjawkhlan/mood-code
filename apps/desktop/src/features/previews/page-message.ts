import { isRecord } from '@/lib/parse'

const MAX_HEIGHT_PX = 20_000
const MAX_LINK_CHARS = 2_048

export type PageReport = { height: number; view: number; isDrawn: boolean; isBlocked: boolean; isLoaded: boolean }

export type PageMessage =
  | { type: 'report'; report: PageReport }
  | { type: 'leave' }
  | { type: 'link'; url: string; host: string }

const pixels = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(MAX_HEIGHT_PX, Math.ceil(value)) : null

const readLink = (value: string): PageMessage | null => {
  if (value.length > MAX_LINK_CHARS || !URL.canParse(value)) return null
  const { protocol, username, password, hostname, href } = new URL(value)
  if (protocol !== 'https:' || username !== '' || password !== '') return null
  return { type: 'link', url: href, host: hostname }
}

// Everything in `data` is the page's word: the caller checks which frame sent it, and nothing here is trusted further.
export const readPageMessage = (data: unknown): PageMessage | null => {
  if (!isRecord(data) || data.moodPage !== 1) return null
  if (data.leave === true) return { type: 'leave' }
  if (typeof data.link === 'string') return readLink(data.link)
  const height = pixels(data.height)
  const view = pixels(data.view)
  if (height === null || view === null) return null
  return {
    type: 'report',
    report: {
      height,
      view,
      isDrawn: data.isDrawn === true,
      isBlocked: data.isBlocked === true,
      isLoaded: data.isLoaded === true
    }
  }
}

export type EmptyReason = 'blocked' | 'empty'

export const emptyReason = (report: PageReport | null): EmptyReason | null => {
  if (report === null || !report.isLoaded || (report.isDrawn && report.height > 0)) return null
  return report.isBlocked ? 'blocked' : 'empty'
}
