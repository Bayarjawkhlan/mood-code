import { msg } from '@lingui/core/macro'
import { ISSUES_URL } from '@/features/shortcuts/constants'

const REPO_URL = 'https://github.com/Bayarjawkhlan/mood-code'

// The landing site (apps/web) until it has its own domain; see apps/web/docs/knowledge/architecture.md.
const SITE_URL = 'https://mood-code.pages.dev'

export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

// Applies to automatic checks only; Check for updates always asks.
export const MIN_CHECK_GAP_MS = 60 * 60 * 1000

export const releaseNotesUrl = (version: string) => `${REPO_URL}/releases/tag/v${version}`

export const aboutLinks = (version: string) => [
  { label: msg`Website`, url: SITE_URL },
  { label: 'GitHub', url: REPO_URL },
  { label: msg`Release notes`, url: releaseNotesUrl(version) },
  { label: msg`Licenses`, url: `${SITE_URL}/licenses` },
  { label: msg`Report an issue`, url: ISSUES_URL }
]
