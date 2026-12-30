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

const run = (command: string, args: Array<string>) =>
  execFileSync(command, args, { cwd: ROOT, encoding: 'utf8' }).trim()

const git = (...args: Array<string>) => run('git', args)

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

const shotsVersion = () => {
  const manifest = JSON.parse(read('apps/web/src/data/shot-manifest.json')) as Record<string, { app?: string }>
  const versions = Object.values(manifest).flatMap((shot) => (shot.app ? [shot.app] : []))
  return versions.toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(0)
}

const main = () => {
  const wanted = process.argv[2]
  if (!wanted) fail('usage: pnpm release <patch|minor|major|x.y.z>')

  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch !== 'main') fail(`releases are cut from main, but this is ${branch}.`)
  if (git('status', '--porcelain') !== '') fail('the working tree has uncommitted changes. Commit or stash them first.')
  git('fetch', '--quiet', 'origin', 'main')
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main'))
    fail('main is not in sync with origin/main. Pull first.')

  try {
    run('node', ['apps/desktop/scripts/music/check.ts', '--release'])
  } catch {
    fail('the music player has no default tracks yet, or one has an incomplete license record.')
  }

  const current = (JSON.parse(read(FILES[0].file)) as { version: string }).version
  const version = nextVersion(current, wanted)
  if (version === current) fail(`the version is already ${version}.`)
  const tag = `v${version}`
  if (git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`) !== '') fail(`the tag ${tag} already exists.`)
  const branchName = `release/${tag}`
  if (git('ls-remote', '--heads', 'origin', branchName) !== '')
    fail(`the branch ${branchName} already exists on origin.`)

  git('switch', '--create', branchName)
  for (const { file, pattern } of FILES) {
    const text = read(file)
    if (!pattern.test(text)) fail(`could not find the version in ${file}.`)
    writeFileSync(path.join(ROOT, file), text.replace(pattern, `$1${version}`))
  }

  // The PR title becomes the squash commit, and pr-title.yml allows no `release` scope.
  const title = `chore: release ${tag}`
  git('add', ...FILES.map(({ file }) => file))
  git('commit', '--message', title)
  git('push', '--set-upstream', 'origin', branchName)
  const url = run('gh', [
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    branchName,
    '--title',
    title,
    '--body',
    `Bumps the desktop app from ${current} to ${version}. Merging it starts the Release workflow, which tags ${tag} and drafts the release.`
  ])
  git('switch', 'main')

  console.log(`Opened ${url} to release ${current} → ${version}.`)
  console.log('Merge it to build the release, then publish the draft on the Releases page.')
  const shotsOn = shotsVersion()
  if (shotsOn && shotsOn !== version)
    console.log(`The website's screenshots show ${shotsOn}. Retake them if this release changes a screen.`)
}

main()
