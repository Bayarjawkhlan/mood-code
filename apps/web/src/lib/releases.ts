import { LATEST_RELEASE_API } from '@/lib/site'

export const PLATFORMS = [
  { id: 'macos', label: 'macOS' },
  { id: 'windows', label: 'Windows' },
  { id: 'linux', label: 'Linux' }
] as const

export type Platform = (typeof PLATFORMS)[number]['id']

type Asset = { name: string; url: string; size: number }
export type Release = { tag: string; url: string; publishedAt: string; assets: Array<Asset> }
export type Download = Asset & { label: string }

type Rule = { platform: Platform; label: string; test: RegExp }

// Names follow tauri-action: `Mood Code_0.1.0_aarch64.dmg`, `_x64_en-US.msi`, `_x64-setup.exe`, `_amd64.AppImage`, `-1.x86_64.rpm`.
const RULES: ReadonlyArray<Rule> = [
  { platform: 'macos', label: 'Apple silicon', test: /_(aarch64|arm64)\.dmg$/i },
  { platform: 'macos', label: 'Intel', test: /_(x64|x86_64)\.dmg$/i },
  { platform: 'macos', label: 'Universal', test: /_universal\.dmg$/i },
  { platform: 'windows', label: 'Installer (.msi)', test: /_(x64|x86_64)(_[a-z]{2}-[A-Z]{2})?\.msi$/i },
  { platform: 'windows', label: 'Setup (.exe)', test: /_(x64|x86_64)-setup\.exe$/i },
  { platform: 'linux', label: 'AppImage', test: /_(amd64|x86_64|x64)\.AppImage$/i },
  { platform: 'linux', label: 'Debian, Ubuntu (.deb)', test: /_(amd64|x86_64|x64)\.deb$/i },
  { platform: 'linux', label: 'Fedora, openSUSE (.rpm)', test: /[-.](x86_64|amd64)\.rpm$/i }
]

export const downloadsFor = (release: Release, platform: Platform): Array<Download> =>
  RULES.filter((rule) => rule.platform === platform).flatMap((rule) => {
    const asset = release.assets.find((item) => rule.test.test(item.name))
    return asset ? [{ ...asset, label: rule.label }] : []
  })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseAsset = (raw: unknown): Asset | null => {
  if (!isRecord(raw)) return null
  const { name, browser_download_url: url, size } = raw
  if (typeof name !== 'string' || typeof url !== 'string' || !url.startsWith('https://')) return null
  return { name, url, size: typeof size === 'number' ? size : 0 }
}

const parseRelease = (raw: unknown): Release | null => {
  if (!isRecord(raw) || typeof raw.tag_name !== 'string' || typeof raw.html_url !== 'string') return null
  if (!Array.isArray(raw.assets)) return null
  const assets = raw.assets.map(parseAsset).filter((asset): asset is Asset => asset !== null)
  const publishedAt = typeof raw.published_at === 'string' ? raw.published_at : ''
  return { tag: raw.tag_name, url: raw.html_url, publishedAt, assets }
}

export const fetchLatestRelease = async (signal?: AbortSignal): Promise<Release | null> => {
  const response = await fetch(LATEST_RELEASE_API, { signal, headers: { Accept: 'application/vnd.github+json' } })
  if (!response.ok) return null
  const release = parseRelease(await response.json())
  const hasDownload = release ? PLATFORMS.some((platform) => downloadsFor(release, platform.id).length > 0) : false
  return hasDownload ? release : null
}

type NavigatorWithHints = Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }

export const detectPlatform = (): Platform | null => {
  const nav = navigator as NavigatorWithHints
  const hint = `${nav.userAgentData?.platform ?? ''} ${nav.platform} ${nav.userAgent}`
  if (nav.userAgentData?.mobile === true || /iPhone|iPad|iPod|Android/i.test(hint)) return null
  if (/Mac/i.test(hint)) return 'macos'
  if (/Win/i.test(hint)) return 'windows'
  if (/Linux|X11|CrOS/i.test(hint)) return 'linux'
  return null
}

export const formatSize = (bytes: number) => (bytes > 0 ? `${Math.round(bytes / 1_000_000)} MB` : '')
