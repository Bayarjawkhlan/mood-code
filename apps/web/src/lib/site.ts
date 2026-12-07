export const REPO = 'Bayarjawkhlan/mood-code'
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

export const PAGES: Record<PagePath, { title: string; description: string }> = {
  '/': {
    title: 'Mood Code: Claude Code and Codex with an editor and terminal',
    description:
      'A desktop app that runs Claude Code and Codex sessions next to a code editor and a terminal, in one lightweight Tauri window. Free and open source.'
  },
  '/download': {
    title: 'Download Mood Code for macOS, Windows and Linux',
    description: 'Get the latest Mood Code release from GitHub for macOS (Apple Silicon and Intel), Windows and Linux.'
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

export const NOT_FOUND_PAGE = {
  title: 'Page not found: Mood Code',
  description: 'This page does not exist.'
}

export const pageMeta = (pathname: string) => PAGES[pathname as PagePath] ?? NOT_FOUND_PAGE
