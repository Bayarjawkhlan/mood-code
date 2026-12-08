const REPO = 'Bayarjawkhlan/mood-code'
export const REPO_URL = `https://github.com/${REPO}`
export const RELEASES_URL = `${REPO_URL}/releases`
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`

export const NAV = [
  { to: '/', label: 'Home' },
  { to: '/download', label: 'Download' },
  { to: '/mobile', label: 'Mobile' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/licenses', label: 'Licenses' }
] as const

export type PagePath = (typeof NAV)[number]['to']

export const HEADER_LINKS = [
  { to: '/', hash: 'features', label: 'Features' },
  { to: '/', hash: 'safety', label: 'Safety' },
  { to: '/mobile', hash: undefined, label: 'Mobile' },
  { to: '/', hash: 'faq', label: 'FAQ' }
] as const

const PAGES: Record<PagePath, { title: string; description: string }> = {
  '/': {
    title: 'Mood Code: Claude Code, Codex, an editor and a terminal in one window',
    description:
      'A desktop app that runs Claude Code, Codex, OpenCode and Gemini CLI threads side by side, with a code editor, a terminal and Git in one small Tauri window. Free and open source.'
  },
  '/download': {
    title: 'Download Mood Code for macOS, Windows and Linux',
    description: 'Get the latest Mood Code release from GitHub for macOS (Apple silicon and Intel), Windows and Linux.'
  },
  '/mobile': {
    title: 'Mood Code for your phone',
    description:
      'The Mood Code phone app is coming. It pairs with the desktop app by QR code and talks to it directly, encrypted, with no server in between.'
  },
  '/privacy': {
    title: 'Privacy policy: Mood Code',
    description:
      'Mood Code has no account, no analytics and no server of its own. What it stores on your computer and which services it contacts.'
  },
  '/licenses': {
    title: 'Open source licenses: Mood Code',
    description: 'The npm packages and Rust crates Mood Code is built from, grouped by license.'
  }
}

const NOT_FOUND_PAGE = {
  title: 'Page not found: Mood Code',
  description: 'This page does not exist.'
}

export const pageMeta = (pathname: string) => PAGES[pathname as PagePath] ?? NOT_FOUND_PAGE
