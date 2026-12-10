import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

type Shot = { device: 'desktop' | 'phone'; display: number }
type Entry = { width: number; height: number; v: string }

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '..', '..')
const captures = join(here, 'captures')
const out = join(web, 'public', 'shots')
const manifestFile = join(web, 'src', 'data', 'shot-manifest.json')

const list = JSON.parse(readFileSync(join(here, 'shots.json'), 'utf8')) as { shots: Record<string, Shot> }
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, Entry>

const wanted = process.argv.slice(2)
for (const id of wanted) {
  if (!(id in list.shots)) throw new Error(`${id} is not in shots.json`)
}
const ids = wanted.length > 0 ? wanted : Object.keys(list.shots)

mkdirSync(out, { recursive: true })
let encoded = 0

for (const id of ids) {
  const shot = list.shots[id]
  const source = join(captures, `${id}.png`)
  if (!shot || !existsSync(source)) {
    if (wanted.length > 0) throw new Error(`no capture at ${source}`)
    continue
  }
  const png = readFileSync(source)
  const meta = await sharp(png).metadata()
  if (!meta.width || !meta.height) throw new Error(`${source} has no size`)
  if (shot.device === 'desktop' && !meta.hasAlpha) {
    console.warn(`${id}: no transparency; a desktop shot should be the whole window with its shadow`)
  }

  // 2x is twice the widest the page ever shows it, never more than the capture has.
  // Kept even so the srcset can state the 2x file's width as exactly twice the 1x.
  const width2x = Math.min(shot.display * 2, meta.width - (meta.width % 2))
  const width1x = width2x / 2
  const height1x = Math.round((meta.height * width1x) / meta.width)

  for (const [scale, width] of [
    ['1x', width1x],
    ['2x', width2x]
  ] as const) {
    const resized = sharp(png).resize({ width })
    await resized
      .clone()
      .avif({ quality: 55, effort: 6 })
      .toFile(join(out, `${id}-${scale}.avif`))
    await resized
      .clone()
      .webp({ quality: 82, alphaQuality: 90 })
      .toFile(join(out, `${id}-${scale}.webp`))
  }

  manifest[id] = { width: width1x, height: height1x, v: createHash('sha256').update(png).digest('hex').slice(0, 8) }
  encoded += 1
  console.log(`${id}: ${width1x}x${height1x} and ${width2x}w, AVIF and WebP`)
}

const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(manifestFile, `${JSON.stringify(sorted, null, 2)}\n`)
console.log(`${encoded} shot${encoded === 1 ? '' : 's'} encoded; manifest has ${Object.keys(sorted).length}`)
