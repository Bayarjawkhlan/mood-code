import type { Job, JobView } from './types'

export type Overlap = {
  file: string
  others: Array<{ id: string; title: string }>
}

const URL_TEXT = /\bhttps?:\/\/\S+/g

const PATH_TEXT = /(?:[\w@.()[\]-]+\/)+[\w@.[\]-]+\.\w{1,8}\b|\b[\w@-][\w@.-]*\.[a-z][a-z0-9]{0,7}\b/g

const CODE_FILE =
  /\.(?:[cm]?[jt]sx?|rs|go|py|rb|java|kt|swift|cs|cpp|cc|c|h|hpp|m|mm|php|ex|exs|scala|sql|css|scss|html|vue|svelte|astro|json|jsonc|toml|ya?ml|md|mdx|po|sh|gradle|graphql|prisma|proto)$/i

// Names that say nothing about which file is meant, and product names that look like files.
const COMMON_NAME =
  /^(?:index|main|mod|lib|utils?|types?|constants|store|page|route|layout|package|tsconfig|readme|cargo|styles?|config|app|test|node|next|vue|nuxt|react|three|express|chart|d3)\.\w+$/i

const LOCKFILE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|[\w-]+\.lock|go\.sum)$/

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const pathsInText = (text: string) =>
  (text.replace(URL_TEXT, ' ').match(PATH_TEXT) ?? [])
    .map((path) => path.replace(/^\.\//, ''))
    .filter((path) => CODE_FILE.test(path) && (path.includes('/') || !COMMON_NAME.test(path)))

type Named = Pick<Job, 'title' | 'description' | 'quote' | 'doneWhen' | 'touches'>

const namedFiles = (job: Named) => [
  ...job.touches,
  ...pathsInText(
    [job.title, job.description, job.quote?.text ?? '', ...job.doneWhen.map(({ text }) => text)].join('\n')
  )
]

// `persist.ts` in one job and `src/lib/persist.ts` in another are the same file as far as anyone can tell.
const isSameFile = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)

type Known = {
  jobs: ReadonlyArray<Job>
  views: ReadonlyMap<string, JobView>
  // What Git says the running ones have changed so far.
  changed: ReadonlyMap<string, ReadonlyArray<string>>
}

const MAX_SHOWN = 5

export const overlapsOf = ({ jobs, views, changed }: Known): Map<string, Array<Overlap>> => {
  const byName = new Map<string, Array<{ job: Job; file: string }>>()
  const files = new Map<string, Array<string>>()
  for (const job of jobs) {
    const column = views.get(job.id)?.column
    if (column === undefined || column === 'done' || job.projectId === null) continue
    const real = changed.get(job.id) ?? []
    const own = [...new Set(real.length > 0 ? real : namedFiles(job))].filter((file) => !LOCKFILE.test(file))
    files.set(job.id, own)
    // One that only sits in Pending is warned, but is no reason for a warning.
    if (column === 'pending') continue
    for (const file of own) byName.set(nameOf(file), [...(byName.get(nameOf(file)) ?? []), { job, file }])
  }
  const overlaps = new Map<string, Array<Overlap>>()
  for (const job of jobs) {
    const found = (files.get(job.id) ?? []).flatMap((file): Array<Overlap> => {
      const others = new Map(
        (byName.get(nameOf(file)) ?? [])
          .filter((other) => other.job.id !== job.id && other.job.projectId === job.projectId)
          .filter((other) => isSameFile(other.file, file))
          .map((other) => [other.job.id, other.job.title])
      )
      return others.size === 0 ? [] : [{ file, others: [...others].map(([id, title]) => ({ id, title })) }]
    })
    if (found.length > 0) overlaps.set(job.id, found.slice(0, MAX_SHOWN))
  }
  return overlaps
}
