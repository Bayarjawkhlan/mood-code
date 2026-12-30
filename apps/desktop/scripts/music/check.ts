import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { recordProblems } from './record.ts'
import type { ReleasedTrack } from './record.ts'

const LIST = path.resolve(import.meta.dirname, '../../src-tauri/music/tracks.json')

const tracks = JSON.parse(readFileSync(LIST, 'utf8')) as Array<ReleasedTrack>
const problems = tracks.flatMap((track) => recordProblems(track, track.id))
if (new Set(tracks.map((track) => track.id)).size !== tracks.length) problems.push('Two tracks share an id.')
if (process.argv.includes('--release') && tracks.length === 0) {
  problems.push('There are no default tracks yet. Add them with `pnpm --filter @mood-code/desktop music <folder>`.')
}

if (problems.length > 0) {
  console.error(`Default tracks:\n${problems.join('\n')}`)
  process.exit(1)
}
