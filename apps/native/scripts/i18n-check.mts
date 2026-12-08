import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const locales = join(root, 'src/locales')
const copy = mkdtempSync(join(tmpdir(), 'mood-native-i18n-'))

const problems: string[] = []

try {
  cpSync(locales, copy, { recursive: true })
  execFileSync('pnpm', ['exec', 'lingui', 'extract', '--clean'], {
    cwd: root,
    env: { ...process.env, LINGUI_CATALOGS: copy },
    stdio: 'pipe'
  })
  // src/locales also holds i18n.ts; only its folders are catalogs.
  const catalogs = readdirSync(locales, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  for (const { name: locale } of catalogs) {
    const file = join(locale, 'messages.po')
    if (readFileSync(join(locales, file), 'utf8') !== readFileSync(join(copy, file), 'utf8')) {
      problems.push(`src/locales/${file} is stale: run pnpm i18n:extract`)
    }
  }
} finally {
  rmSync(copy, { recursive: true, force: true })
}

// A PO entry is a block of lines; msgstr may continue over several quoted lines.
const entries = readFileSync(join(locales, 'de/messages.po'), 'utf8').split(/\n\n+/)
const field = (entry: string, name: string) => {
  const lines = new RegExp(`^${name} ((?:".*"\\n?)+)`, 'm').exec(entry)?.[1] ?? ''
  return [...lines.matchAll(/"(.*)"/g)].map((match) => match[1]).join('')
}
for (const entry of entries) {
  const id = field(entry, 'msgid')
  if (id && !field(entry, 'msgstr')) problems.push(`German message missing: ${id}`)
}

// The macro useLingui only compiles when destructured; a bare call type-checks but throws at render.
const MACRO_IMPORT = /import \{[^}]*\buseLingui\b[^}]*\} from '@lingui\/react\/macro'/
const BARE_CALL = /^\s*useLingui\(\)/m
for (const entry of readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue
  const path = join(entry.parentPath, entry.name)
  const source = readFileSync(path, 'utf8')
  if (MACRO_IMPORT.test(source) && BARE_CALL.test(source)) {
    problems.push(`${path.slice(root.length + 1)}: call useLingui() from @lingui/react, not the macro`)
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('Catalogs are current and every German message is filled.')
