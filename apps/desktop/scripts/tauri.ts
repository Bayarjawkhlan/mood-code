import { run } from '@tauri-apps/cli'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'

const DEV_CONFIG = path.resolve(import.meta.dirname, '../src-tauri/tauri.dev.conf.json')
const IDENTITY = /^\s*\d+\) ([0-9A-F]{40}) "Apple Development: /m

const [command, ...rest] = process.argv.slice(2)
const { env } = process

// macOS ties permissions to an ad hoc build's hash, so without a certificate every rebuild loses them.
if (process.platform === 'darwin' && command === 'build' && !env.CI && !env.APPLE_SIGNING_IDENTITY) {
  const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
  const identity = IDENTITY.exec(identities)?.[1]
  if (identity) {
    env.APPLE_SIGNING_IDENTITY = identity
    console.log('tauri: signing with your Apple Development certificate')
  } else {
    console.warn('tauri: no Apple Development certificate, so macOS will drop permissions after each rebuild')
  }
}

const isDev = command === 'dev' || (command === 'build' && (rest.includes('--debug') || rest.includes('-d')))
const args = [...(command ? [command] : []), ...(isDev ? ['--config', DEV_CONFIG] : []), ...rest]

try {
  await run(args, 'pnpm tauri')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
