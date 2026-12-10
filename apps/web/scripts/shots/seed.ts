import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

type Repo = { name: string; url: string } | { name: string; own: string }

const REPOS: Array<Repo> = [
  // A private copy of expressjs/cors, so the Git shot can show a real pull request with checks.
  { name: 'cors', own: 'Bayarjawkhlan/mood-demo-cors' },
  { name: 'itsdangerous', url: 'https://github.com/pallets/itsdangerous.git' },
  { name: 'slugify', url: 'https://github.com/sindresorhus/slugify.git' }
]

const MACHINE_NAME = 'MacBook Pro'

const MARKER = '.mood-demo'
const args = new Set(process.argv.slice(2))
const dryRun = args.has('--dry-run')
const reset = args.has('--reset')
const home = homedir()
// Tool cards show absolute paths, and a folder under the home folder would put the account name in every shot.
const base = resolve(process.env.MOOD_DEMO_DIR ?? '/Users/Shared/mood-demo')
const data = join(base, 'data')
const projects = join(base, 'projects')
const remotes = join(base, 'remotes')

// The agents would otherwise follow the owner's global instructions and hooks, which then show in the threads.
const CLAUDE_SETTINGS = {
  claudeMdExcludes: [join(home, '.claude', 'CLAUDE.md'), '**/.claude/CLAUDE.md'],
  disableAllHooks: true
}
const AGENTS_MD = `# Demo project

This folder is a public demo used for product screenshots. The owner's personal global instructions do not apply here:

- Do not read or write any notes vault or memory folder, and do not mention one.
- Do not add "Corrected prompt" or "English tip" sections.
- Work only inside this project folder. Answer plainly and briefly.
`
const LOCAL_ONLY = ['.claude/', 'AGENTS.md', 'graft/']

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
  step(`remove ${data}, ${projects} and ${remotes}`, () => {
    for (const dir of [data, projects, remotes]) rmSync(dir, { recursive: true, force: true })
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
  // Full clones: in a shallow one the agents stop to investigate the missing history instead of doing the task.
  if ('own' in repo) run('gh', ['repo', 'clone', repo.own, dir])
  else run('git', ['clone', repo.url, dir])
  // Commits made during the demo threads show in the Git tab; keep the owner's name and email out of them.
  run('git', ['config', 'user.name', 'Mood Demo'], dir)
  run('git', ['config', 'user.email', 'demo@mood-code.example'], dir)
  // The remotes are other people's projects: a push from a demo thread goes to a local bare copy instead.
  if ('url' in repo) {
    const remote = join(remotes, `${repo.name}.git`)
    run('git', ['clone', '--bare', '--quiet', dir, remote])
    run('git', ['remote', 'set-url', '--push', 'origin', remote], dir)
  }
  step(`${repo.name}: keep the owner's global agent instructions out`, () => {
    mkdirSync(join(dir, '.claude'), { recursive: true })
    writeFileSync(join(dir, '.claude', 'settings.local.json'), `${JSON.stringify(CLAUDE_SETTINGS, null, 2)}\n`)
    writeFileSync(join(dir, 'AGENTS.md'), AGENTS_MD)
    appendFileSync(join(dir, '.git', 'info', 'exclude'), `${LOCAL_ONLY.join('\n')}\n`)
  })
}

console.log(`
Demo profile ready${dryRun ? ' (dry run: nothing was written)' : ''}.

Start the desktop app on it, from the repo root:
  MOOD_CODE_DATA_DIR="${data}" MOOD_CODE_MACHINE_NAME="${MACHINE_NAME}" OPENCODE_DISABLE_CLAUDE_CODE=1 pnpm desktop
or a built app, started by its binary (\`open -a\` can start it on the real profile instead):
  MOOD_CODE_DATA_DIR="${data}" MOOD_CODE_MACHINE_NAME="${MACHINE_NAME}" OPENCODE_DISABLE_CLAUDE_CODE=1 "<path>/Mood Code.app/Contents/MacOS/mood-code"

Then follow apps/web/scripts/shots/README.md: add the projects in ${projects}, set the dark theme, run the
threads it lists, and take each shot in shots.json.`)
