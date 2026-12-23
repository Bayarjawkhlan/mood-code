import type { Bot } from '@/lib/ipc'

export type Span = { start: number; end: number }

export type PrivateNames = { repos: ReadonlyArray<string>; paths: ReadonlyArray<string> }

const PATH_REST = '[^\\s"\'`<>()\\[\\],;]*'

const PATTERNS = [
  new RegExp(`(?<![\\w.])~/${PATH_REST}`, 'g'),
  new RegExp(`/(?:Users|home)/[^\\s/"'\`]+${PATH_REST}`, 'g'),
  /\b(?:gh[opsur]_|github_pat_|glpat-|xox[a-z]-|xapp-|sk-|sk_live_|rk_live_|lin_api_|npm_|AKIA|ASIA|AIza|ya29\.)[\w./-]{8,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /https:\/\/hooks\.slack\.com\/\S+/g,
  /(?<=:\/\/)[^\s/:@]+:[^\s/@]+(?=@)/g,
  /\b(?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?(?=\S*\d)[^\s"']{6,}/gi
]

const LONG_CODE = /(?<![\w-])[\w-]{32,}(?![\w-])/g

// Letters and digits mixed, but not a name in words such as `2026-06-release-notes-for-the-desktop-app`.
const isCode = (text: string) =>
  /\d/.test(text) && /[a-z]/i.test(text) && text.split(/[-_]/).some((part) => /\d/.test(part) && part.length >= 16)

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const SHORTEST_NAME = 3

const nameRules = ({ repos, paths }: PrivateNames) => {
  const names = repos.flatMap((repo) => [repo, repo.split('/')[1] ?? '']).filter((name) => name.length >= SHORTEST_NAME)
  return [
    ...names.map((name) => new RegExp(`(?<![\\w.-])${escaped(name)}(?![\\w-])`, 'gi')),
    ...paths.filter((path) => path.length > 1).map((path) => new RegExp(escaped(path) + PATH_REST, 'g'))
  ]
}

// Repository names, paths and likely keys, in order and without overlaps. It is a hint, never a promise to find all.
export const privateSpans = (text: string, names: PrivateNames): Array<Span> => {
  const found = [
    ...[...PATTERNS, ...nameRules(names)].flatMap((rule) => [...text.matchAll(rule)]),
    ...[...text.matchAll(LONG_CODE)].filter(([match]) => isCode(match))
  ]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .sort((a, b) => a.start - b.start || b.end - a.end)
  const spans: Array<Span> = []
  for (const span of found) {
    const last = spans.at(-1)
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end)
    else spans.push(span)
  }
  return spans
}

export const privateNamesOf = (bot: Pick<Bot, 'github' | 'triggers' | 'projects' | 'homeFolder'>): PrivateNames => ({
  repos: [
    ...new Set([
      ...bot.github.repos,
      ...bot.triggers.flatMap((trigger) => (trigger.when.type === 'github' ? trigger.when.repos : []))
    ])
  ],
  paths: [bot.homeFolder, ...bot.projects.map((project) => project.path)]
})
