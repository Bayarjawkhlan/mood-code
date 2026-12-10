import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// One entry per npm-distributed plugin tool. Bump a version here, run `pnpm --filter @mood-code/desktop plugins:npm`
// (optionally followed by the ids to regenerate), and commit the regenerated JSON beside the Rust catalog.
const TOOLS = [
  { id: 'pyright', spec: 'pyright@1.1.414' },
  { id: 'intelephense', spec: 'intelephense@1.18.5' },
  { id: 'bash-language-server', spec: 'bash-language-server@5.8.1' },
  { id: 'vscode-langservers-extracted', spec: 'vscode-langservers-extracted@4.10.0' },
  { id: 'yaml-language-server', spec: 'yaml-language-server@2.0.0' },
  { id: 'sql-formatter', spec: 'sql-formatter@15.10.0' },
  { id: 'dockerfile-language-server-nodejs', spec: 'dockerfile-language-server-nodejs@0.15.0' }
]

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/src/plugins/npm')
const REGISTRY = 'https://registry.npmjs.org'

type LockedFile = { path: string; url: string; integrity: string; size: number }

const integrities = (lockfile: string) => {
  const found = new Map<string, string>()
  const pattern = /^ {2}'?((?:@[^@\s/]+\/)?[^@\s]+)@([^:'\s]+)'?:\n {4}resolution: \{integrity: (sha512-[^,}\s]+)/gm
  for (const match of lockfile.matchAll(pattern)) found.set(`${match[1]}@${match[2]}`, match[3] ?? '')
  return found
}

const packagesUnder = (root: string, relative: string): Array<{ path: string; name: string; version: string }> => {
  const dir = join(root, relative)
  if (!existsSync(dir)) return []
  const found: Array<{ path: string; name: string; version: string }> = []
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue
    const names = entry.startsWith('@') ? readdirSync(join(dir, entry)).map((name) => `${entry}/${name}`) : [entry]
    for (const name of names) {
      const path = `${relative}/${name}`
      const manifest = join(root, path, 'package.json')
      if (!existsSync(manifest)) continue
      const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }
      found.push({ path, name, version }, ...packagesUnder(root, `${path}/node_modules`))
    }
  }
  return found
}

const tarballUrl = (name: string, version: string) => `${REGISTRY}/${name}/-/${name.split('/').pop()}-${version}.tgz`

const sizeOf = async (url: string) => {
  // The registry sends no Content-Length on HEAD, so the tarball is fetched to measure it.
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not fetch ${url}: ${response.status}`)
  return (await response.arrayBuffer()).byteLength
}

const lock = async (spec: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'mood-code-npm-lock-'))
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'lock', private: true }))
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'nodeLinker: hoisted\n')
    execFileSync('pnpm', ['add', spec, '--ignore-scripts', '--no-optional'], { cwd: dir, stdio: 'ignore' })
    const known = integrities(readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8'))
    const files: Array<LockedFile> = []
    for (const item of packagesUnder(dir, 'node_modules')) {
      const integrity = known.get(`${item.name}@${item.version}`)
      if (!integrity) throw new Error(`No integrity for ${item.name}@${item.version}`)
      const url = tarballUrl(item.name, item.version)
      files.push({ path: item.path, url, integrity, size: await sizeOf(url) })
    }
    return files.sort((a, b) => a.path.localeCompare(b.path))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const wanted = process.argv.slice(2)

for (const tool of TOOLS.filter((item) => wanted.length === 0 || wanted.includes(item.id))) {
  const at = tool.spec.lastIndexOf('@')
  const files = await lock(tool.spec)
  const out = { package: tool.spec.slice(0, at), version: tool.spec.slice(at + 1), files }
  writeFileSync(join(OUT_DIR, `${tool.id}.json`), `${JSON.stringify(out, null, 1)}\n`)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  console.log(`${tool.id}: ${files.length} packages, ${(total / 1_000_000).toFixed(1)} MB`)
}
