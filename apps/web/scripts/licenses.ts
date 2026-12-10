import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Ecosystem = 'npm' | 'cargo' | 'schema' | 'tool'
type Entry = { name: string; versions: Array<string>; license: string; url: string; ecosystem: Ecosystem }

type PnpmPackage = { name: string; versions: Array<string>; paths: Array<string>; license: string; homepage?: string }

type CargoPackage = {
  id: string
  name: string
  version: string
  license: string | null
  repository: string | null
  homepage: string | null
}
type CargoNode = { id: string; deps: Array<{ pkg: string; dep_kinds: Array<{ kind: string | null }> }> }
type CargoMetadata = { packages: Array<CargoPackage>; resolve: { root: string; nodes: Array<CargoNode> } }

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const output = join(root, 'apps/web/src/data/licenses.json')
const NPM_PACKAGES = ['apps/desktop', 'apps/web']
const CARGO_MANIFEST = 'apps/desktop/src-tauri/Cargo.toml'
const SCHEMA_SOURCES = 'apps/desktop/src-tauri/src/plugins/schemas/sources.json'
// Dev-dependencies whose files are copied into the app: `pnpm licenses --prod` cannot see them.
const BUNDLED = [{ name: 'simple-icons', dir: 'packages/protocol' }]

const TOOL_LICENSES = 'apps/desktop/src-tauri/src/plugins/tool-licenses.json'

const run = (command: string, args: Array<string>, cwd = root) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// Old Cargo manifests write `MIT/Apache-2.0`; a plain OR list is sorted so `A OR B` and `B OR A` group together.
const normalizeLicense = (raw: string | null | undefined) => {
  if (!raw?.trim()) return 'Unknown'
  let license = raw.trim().replace(/\s*\/\s*/g, ' OR ')
  if (/^\([^()]*\)$/.test(license)) license = license.slice(1, -1)
  const terms = license.split(' OR ')
  if (terms.length > 1 && terms.every((term) => /^[\w.+-]+$/.test(term))) license = terms.sort().join(' OR ')
  return license
}

const normalizeUrl = (raw: string | undefined | null) => {
  if (!raw) return null
  let url = raw
    .trim()
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/#.*$/, '')
  url = url.replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://')
  url = url.replace(/^git@([^:]+):/, 'https://$1/')
  if (/^github:/.test(url)) url = url.replace(/^github:/, 'https://github.com/')
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`
  return /^https?:\/\//.test(url) ? url.replace(/^http:/, 'https:') : null
}

const npmRepository = (packagePath: string | undefined) => {
  if (!packagePath) return null
  try {
    const manifest = JSON.parse(readFileSync(join(packagePath, 'package.json'), 'utf8')) as {
      repository?: string | { url?: string }
    }
    const { repository } = manifest
    return normalizeUrl(typeof repository === 'string' ? repository : repository?.url)
  } catch {
    return null
  }
}

const npmEntries = (dir: string): Array<Entry> => {
  const groups = JSON.parse(run('pnpm', ['licenses', 'list', '--json', '--prod'], join(root, dir))) as Record<
    string,
    Array<PnpmPackage>
  >
  return Object.values(groups)
    .flat()
    .filter((item) => !item.name.startsWith('@mood-code/'))
    .map((item) => ({
      name: item.name,
      versions: item.versions,
      license: normalizeLicense(item.license),
      url: npmRepository(item.paths[0]) ?? normalizeUrl(item.homepage) ?? `https://www.npmjs.com/package/${item.name}`,
      ecosystem: 'npm'
    }))
}

// Dev-dependencies never ship in the app, so the walk from the root skips edges that are only `dev`.
const cargoEntries = (): Array<Entry> => {
  const metadata = JSON.parse(
    run('cargo', ['metadata', '--format-version', '1', '--manifest-path', CARGO_MANIFEST])
  ) as CargoMetadata
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]))
  const shipped = new Set<string>()
  const queue = [metadata.resolve.root]
  while (queue.length > 0) {
    const id = queue.pop()
    if (id === undefined || shipped.has(id)) continue
    shipped.add(id)
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (dep.dep_kinds.some((kind) => kind.kind !== 'dev')) queue.push(dep.pkg)
    }
  }
  return metadata.packages
    .filter((item) => shipped.has(item.id) && item.id !== metadata.resolve.root)
    .map((item) => ({
      name: item.name,
      versions: [item.version],
      license: normalizeLicense(item.license),
      url: normalizeUrl(item.repository) ?? normalizeUrl(item.homepage) ?? `https://crates.io/crates/${item.name}`,
      ecosystem: 'cargo'
    }))
}

type SchemaSource = { project: string; ref: string; license: string }

// The JSON Schemas shipped with the JSON and YAML plugins, one entry per project they were taken from.
const schemaEntries = (): Array<Entry> => {
  const sources = JSON.parse(readFileSync(join(root, SCHEMA_SOURCES), 'utf8')) as Array<SchemaSource>
  return sources.map((source) => ({
    name: source.project.split('/').pop() ?? source.project,
    versions: [/^[0-9a-f]{40}$/.test(source.ref) ? source.ref.slice(0, 12) : source.ref],
    license: normalizeLicense(source.license),
    url: source.project,
    ecosystem: 'schema'
  }))
}

const bundledEntries = (): Array<Entry> =>
  BUNDLED.map(({ name, dir }) => {
    const path = join(root, dir, 'node_modules', name)
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as {
      version: string
      license?: string
    }
    return {
      name,
      versions: [manifest.version],
      license: normalizeLicense(manifest.license),
      url: npmRepository(path) ?? `https://www.npmjs.com/package/${name}`,
      ecosystem: 'npm'
    }
  })

type ToolLicense = { name: string; version: string; license: string; url: string }

// The formatters, language servers and linters the desktop app's language plugins download or install.
const toolEntries = (): Array<Entry> => {
  const tools = JSON.parse(readFileSync(join(root, TOOL_LICENSES), 'utf8')) as Array<ToolLicense>
  return tools.map((tool) => ({
    name: tool.name,
    versions: [tool.version],
    license: normalizeLicense(tool.license),
    url: tool.url,
    ecosystem: 'tool'
  }))
}

const merge = (entries: Array<Entry>) => {
  const byKey = new Map<string, Entry>()
  for (const entry of entries) {
    const key = `${entry.ecosystem}:${entry.name}`
    const known = byKey.get(key)
    if (!known) byKey.set(key, { ...entry, versions: [...entry.versions] })
    else known.versions = [...new Set([...known.versions, ...entry.versions])]
  }
  return [...byKey.values()]
    .map((entry) => ({
      ...entry,
      versions: entry.versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.ecosystem.localeCompare(b.ecosystem))
}

const packages = merge([
  ...NPM_PACKAGES.flatMap(npmEntries),
  ...bundledEntries(),
  ...cargoEntries(),
  ...schemaEntries(),
  ...toolEntries()
])
writeFileSync(output, JSON.stringify({ packages }, null, 2) + '\n')

const count = (ecosystem: Ecosystem) => packages.filter((entry) => entry.ecosystem === ecosystem).length
console.log(
  `Wrote ${packages.length} packages (${count('npm')} npm, ${count('cargo')} cargo, ${count('schema')} schema, ${count('tool')} tool) to ${output}`
)
