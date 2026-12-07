import { ISSUES_URL } from '@/features/shortcuts/constants'

export const REPO_URL = 'https://github.com/Bayarjawkhlan/mood-code'

// The landing site (apps/web) until it has its own domain; see apps/web/README.md.
export const SITE_URL = 'https://mood-code.pages.dev'

export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

// Applies to automatic checks only; Check for updates always asks.
export const MIN_CHECK_GAP_MS = 60 * 60 * 1000

export const aboutLinks = (version: string) => [
  { label: 'Website', url: SITE_URL },
  { label: 'GitHub', url: REPO_URL },
  { label: 'Release notes', url: `${REPO_URL}/releases/tag/v${version}` },
  { label: 'Licenses', url: `${SITE_URL}/licenses` },
  { label: 'Report an issue', url: ISSUES_URL }
]
