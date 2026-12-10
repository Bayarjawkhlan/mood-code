import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const REPOS = [
  { name: 'cors', url: 'https://github.com/expressjs/cors.git' },
  { name: 'itsdangerous', url: 'https://github.com/pallets/itsdangerous.git' },
  { name: 'slugify', url: 'https://github.com/sindresorhus/slugify.git' }
]

const MARKER = '.mood-demo'
const args = new Set(process.argv.slice(2))
const dryRun = args.has('--dry-run')
const reset = args.has('--reset')
const home = homedir()
const base = resolve(process.env.MOOD_DEMO_DIR ?? join(home, 'mood-demo'))
const data = join(base, 'data')
const projects = join(base, 'projects')

// The real profile lives in these folders; the demo profile must never point at or inside them.
const realProfile = [
  join(home, 'Library', 'Application Support', 'io.github.bayarjawkhlan.moodcode'),
  join(home, '.local', 'share', 'io.github.bayarjawkhlan.moodcode'),
  join(home, '.mood-code')
]

const fail = (message: string): never => {
  console.error(`seed: ${message}`)
  process.exit(1)
}

if (base === home || base === resolve('/')) fail(`refusing to use ${base} as the demo folder`)
for (const real of realProfile) {
  if (base === real || base.startsWith(`${real}/`) || real.startsWith(`${base}/`)) {
    fail(`${base} overlaps the real Mood Code data at ${real}`)
  }
}
if (existsSync(base) && readdirSync(base).length > 0 && !existsSync(join(base, MARKER))) {
  fail(`${base} exists and was not made by this script (no ${MARKER} file); pick another MOOD_DEMO_DIR`)
}

const run = (command: string, commandArgs: Array<string>, cwd?: string) => {
  console.log(`$ ${[command, ...commandArgs].join(' ')}${cwd ? `   (in ${cwd})` : ''}`)
  if (!dryRun) execFileSync(command, commandArgs, { cwd, stdio: 'inherit' })
}

const step = (message: string, action: () => void) => {
  console.log(message)
  if (!dryRun) action()
}

if (reset) {
  step(`remove ${data} and ${projects}`, () => {
    rmSync(data, { recursive: true, force: true })
    rmSync(projects, { recursive: true, force: true })
  })
}

step(`create ${data} and ${projects}`, () => {
  mkdirSync(data, { recursive: true })
  mkdirSync(projects, { recursive: true })
  writeFileSync(join(base, MARKER), 'Made by apps/web/scripts/shots/seed.ts for website screenshots.\n')
})

for (const repo of REPOS) {
  const dir = join(projects, repo.name)
  if (existsSync(join(dir, '.git'))) {
    console.log(`${repo.name}: already cloned`)
    continue
  }
  run('git', ['clone', '--depth', '30', repo.url, dir])
  // Commits made during the demo threads show in the Git tab; keep the owner's name and email out of them.
  run('git', ['config', 'user.name', 'Mood Demo'], dir)
  run('git', ['config', 'user.email', 'demo@mood-code.example'], dir)
  // The remotes are other people's projects: a push from a demo thread must fail rather than reach them.
  run('git', ['remote', 'set-url', '--push', 'origin', 'no-push'], dir)
}

console.log(`
Demo profile ready${dryRun ? ' (dry run: nothing was written)' : ''}.

Start the desktop app on it, from the repo root:
  MOOD_CODE_DATA_DIR="${data}" pnpm desktop
or an installed build:
  open -n -a "Mood Code" --env MOOD_CODE_DATA_DIR="${data}"

Then follow apps/web/scripts/shots/README.md: add the projects in ${projects}, set the dark theme, run the
threads it lists, and take each shot in shots.json.`)
