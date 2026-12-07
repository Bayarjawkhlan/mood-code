import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const TAURI_DIR = 'apps/desktop/src-tauri'
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/
const BUMPS = ['patch', 'minor', 'major'] as const

type Bump = (typeof BUMPS)[number]

// Each pattern matches only the app's own version, and its first group is the text before the number.
const FILES = [
  { file: 'apps/desktop/package.json', pattern: /^( {2}"version": ")[^"]+/m },
  { file: `${TAURI_DIR}/tauri.conf.json`, pattern: /^( {2}"version": ")[^"]+/m },
  { file: `${TAURI_DIR}/Cargo.toml`, pattern: /^(\[package\][^[]*?\nversion = ")[^"]+/m },
  { file: `${TAURI_DIR}/Cargo.lock`, pattern: /^(\[\[package\]\]\nname = "mood-code"\nversion = ")[^"]+/m }
] as const

const fail = (message: string): never => {
  console.error(`release: ${message}`)
  process.exit(1)
}

const git = (...args: Array<string>) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

const isBump = (value: string): value is Bump => BUMPS.some((bump) => bump === value)

const nextVersion = (current: string, wanted: string) => {
  if (!isBump(wanted)) {
    const exact = wanted.replace(/^v/, '')
    if (!VERSION.test(exact)) fail(`"${wanted}" is not patch, minor, major or a version like 1.2.3.`)
    return exact
  }
  const match = VERSION.exec(current) ?? fail(`the current version "${current}" is not a semantic version.`)
  const [major, minor, patch] = [match[1], match[2], match[3]].map(Number)
  if (wanted === 'major') return `${major + 1}.0.0`
  if (wanted === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

const main = () => {
  const wanted = process.argv[2]
  if (!wanted) fail('usage: pnpm release <patch|minor|major|x.y.z>')

  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch !== 'main') fail(`releases are cut from main, but this is ${branch}.`)
  if (git('status', '--porcelain') !== '') fail('the working tree has uncommitted changes. Commit or stash them first.')

  const current = (JSON.parse(read(FILES[0].file)) as { version: string }).version
  const version = nextVersion(current, wanted)
  if (version === current) fail(`the version is already ${version}.`)
  const tag = `v${version}`
  if (git('tag', '--list', tag) !== '') fail(`the tag ${tag} already exists.`)

  for (const { file, pattern } of FILES) {
    const text = read(file)
    if (!pattern.test(text)) fail(`could not find the version in ${file}.`)
    writeFileSync(path.join(ROOT, file), text.replace(pattern, `$1${version}`))
  }

  git('add', ...FILES.map(({ file }) => file))
  git('commit', '--message', `chore(release): ${tag}`)
  git('tag', '--annotate', tag, '--message', tag)

  console.log(`Released ${current} → ${version}: committed "chore(release): ${tag}" and tagged ${tag}.`)
  console.log('Nothing was pushed. To build the release, push the commit and the tag:')
  console.log(`  git push origin main ${tag}`)
}

main()
