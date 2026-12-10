import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The JSON Schemas the JSON and YAML plugins ship. Bump a commit here, run `pnpm --filter @mood-code/desktop
// plugins:schemas`, and commit the regenerated files; which file names use which schema is mapped in `schemas.rs`.
const SCHEMASTORE_COMMIT = '9a94e1924a56546ef6e574467672d6be5a25f2b0'
const COMPOSE_GO_COMMIT = '304f994b056a8a475425c62b8fa228837c550d5b'
const GITLAB_FOSS_COMMIT = 'c9f7369a5c6b6c513fc44982e6563ebffd8f0978'
const TURBOREPO_TAG = 'v2.11.14'

type Source = { project: string; license: string; ref: string; url: (id: string) => string }

const SCHEMASTORE: Source = {
  project: 'https://github.com/SchemaStore/schemastore',
  license: 'Apache-2.0',
  ref: SCHEMASTORE_COMMIT,
  url: (id) =>
    `https://raw.githubusercontent.com/SchemaStore/schemastore/${SCHEMASTORE_COMMIT}/src/schemas/json/${id}.json`
}

const OUTSIDE: Record<string, Source> = {
  'compose-spec': {
    project: 'https://github.com/compose-spec/compose-go',
    license: 'Apache-2.0',
    ref: COMPOSE_GO_COMMIT,
    url: () => `https://raw.githubusercontent.com/compose-spec/compose-go/${COMPOSE_GO_COMMIT}/schema/compose-spec.json`
  },
  'gitlab-ci': {
    project: 'https://gitlab.com/gitlab-org/gitlab-foss',
    license: 'MIT',
    ref: GITLAB_FOSS_COMMIT,
    url: () =>
      `https://gitlab.com/gitlab-org/gitlab-foss/-/raw/${GITLAB_FOSS_COMMIT}/app/assets/javascripts/editor/schema/ci.json`
  },
  turbo: {
    project: 'https://github.com/vercel/turborepo',
    license: 'MIT',
    ref: TURBOREPO_TAG,
    url: () =>
      `https://raw.githubusercontent.com/vercel/turborepo/${TURBOREPO_TAG}/packages/turbo-types/schemas/schema.json`
  }
}

const ROOTS = [
  'package',
  'tsconfig',
  'jsconfig',
  'eslintrc',
  'prettierrc',
  'babelrc',
  'lerna',
  'turbo',
  'github-workflow',
  'github-action',
  'dependabot-2.0',
  'compose-spec',
  'gitlab-ci',
  'pnpm-workspace'
]

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/src/plugins/schemas')
const SCHEMASTORE_URL = /^https?:\/\/(?:www\.|json\.)?schemastore\.org\/([\w.-]+?)(?:\.json)?(#.*)?$/

type Entry = { file: string; url: string; project: string; ref: string; license: string; sha256: string }

// Every reference becomes a sibling file name, so the servers resolve it from disk and never from the network.
// Files end in `.schema.json` so tools never read a bundled `package.json` or `tsconfig.json` as the real thing.
const fileOf = (id: string) => `${id}.schema.json`

const localRef = (ref: string) => {
  const match = SCHEMASTORE_URL.exec(ref) ?? /^([\w.-]+?)\.json(#.*)?$/.exec(ref)
  return match ? { id: match[1] ?? '', fragment: match[2] ?? '' } : null
}

const rewrite = (node: unknown, found: Set<string>, id: string): unknown => {
  if (Array.isArray(node)) return node.map((item) => rewrite(item, found, id))
  if (typeof node !== 'object' || node === null) return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) {
      const local = localRef(value)
      if (local === null) throw new Error(`${id} refers to ${value}, which cannot be bundled`)
      found.add(local.id)
      out[key] = `${fileOf(local.id)}${local.fragment}`
    } else out[key] = rewrite(value, found, id)
  }
  return out
}

const fetchSchema = async (id: string) => {
  const source = OUTSIDE[id] ?? SCHEMASTORE
  const url = source.url(id)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not fetch ${url}: ${response.status}`)
  const text = await response.text()
  return { source, url, text }
}

const entries: Array<Entry> = []
const queue = [...ROOTS]
const done = new Set<string>()
rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })
while (queue.length > 0) {
  const id = queue.shift()
  if (id === undefined || done.has(id)) continue
  done.add(id)
  const { source, url, text } = await fetchSchema(id)
  const found = new Set<string>()
  const schema = rewrite(JSON.parse(text), found, id) as Record<string, unknown>
  // An `$id` on the schema store's site would make servers resolve relative references against that site.
  delete schema.$id
  delete schema.id
  queue.push(...[...found].filter((ref) => !done.has(ref)))
  const file = fileOf(id)
  writeFileSync(join(OUT_DIR, file), `${JSON.stringify(schema)}\n`)
  const sha256 = createHash('sha256').update(text).digest('hex')
  entries.push({ file, url, project: source.project, ref: source.ref, license: source.license, sha256 })
}

entries.sort((a, b) => a.file.localeCompare(b.file))
writeFileSync(join(OUT_DIR, 'sources.json'), `${JSON.stringify(entries, null, 1)}\n`)
console.log(`${entries.length} schemas: ${readdirSync(OUT_DIR).length - 1} files in ${OUT_DIR}`)
