import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { recordProblems } from './record.ts'
import type { ReleasedTrack, TrackRecord } from './record.ts'

// Reads <folder>/tracks.json: a list of { file, title, artist, source, license, checked } for the audio files beside it.
const LIST = path.resolve(import.meta.dirname, '../../src-tauri/music/tracks.json')
const REPO = 'Bayarjawkhlan/mood-code'
const TYPES = ['.mp3', '.m4a', '.flac', '.wav', '.ogg']

const fail = (message: string): never => {
  console.error(`music: ${message}`)
  process.exit(1)
}

const slug = (text: string) =>
  text
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')

const secondsOf = (file: string) => {
  const args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]
  const seconds = Number(execFileSync('ffprobe', args, { encoding: 'utf8' }).trim())
  if (!(seconds > 0)) fail(`ffprobe could not measure ${file}.`)
  return Math.round(seconds * 10) / 10
}

const [folder, release = 'music-1'] = process.argv.slice(2)
if (!folder) fail('usage: pnpm --filter @mood-code/desktop music <folder> [music-2]')
const root = path.resolve(folder ?? '')
const entries = JSON.parse(readFileSync(path.join(root, 'tracks.json'), 'utf8')) as Array<
  Partial<TrackRecord> & { file?: string }
>
const problems = entries.flatMap((entry, index) => {
  const name = entry.file ?? `Track ${index + 1}`
  const isMusic = TYPES.includes(path.extname(name).toLowerCase())
  return [...(isMusic ? [] : [`${name}: "file" must end in ${TYPES.join(', ')}.`]), ...recordProblems(entry, name)]
})
if (problems.length > 0) fail(problems.join('\n'))

const upload = path.join(root, 'upload')
mkdirSync(upload, { recursive: true })
const tracks = (entries as Array<TrackRecord & { file: string }>).map((entry): ReleasedTrack => {
  const from = path.join(root, entry.file)
  const id = slug(`${entry.artist} ${entry.title}`) || fail(`${entry.file}: the title needs a Latin letter or number.`)
  const file = `${id}${path.extname(entry.file).toLowerCase()}`
  copyFileSync(from, path.join(upload, file))
  const bytes = readFileSync(from)
  return {
    id,
    title: entry.title,
    artist: entry.artist,
    source: entry.source,
    license: entry.license,
    checked: entry.checked,
    seconds: secondsOf(from),
    file,
    url: `https://github.com/${REPO}/releases/download/${release}/${file}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length
  }
})
if (new Set(tracks.map((track) => track.id)).size !== tracks.length) fail('two tracks have the same artist and title.')

writeFileSync(LIST, `${JSON.stringify(tracks, null, 2)}\n`)
console.log(`Wrote ${tracks.length} tracks to ${path.relative(process.cwd(), LIST)}. Upload the files with:`)
// The updater reads releases/latest, so a music release must never become the latest one.
console.log(`gh release create ${release} --repo ${REPO} --latest=false --title "Music" ${JSON.stringify(upload)}/*`)
