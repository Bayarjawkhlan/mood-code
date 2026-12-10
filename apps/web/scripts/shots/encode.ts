import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

type Box = { x: number; y: number; width: number; height: number }
type Size = { width: number; height: number }
type Shot = { device: 'desktop' | 'phone'; display: number; crop?: Box; narrow?: { display: number; crop: Box } }
type Entry = Size & { v: string; app: string; radius?: number; narrow?: Size }

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '..', '..')
const captures = join(here, 'captures')
const out = join(web, 'public', 'shots')
const manifestFile = join(web, 'src', 'data', 'shot-manifest.json')

const list = JSON.parse(readFileSync(join(here, 'shots.json'), 'utf8')) as {
  desktop: { scale: number }
  shots: Record<string, Shot>
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, Entry>
const desktop = JSON.parse(readFileSync(join(web, '..', 'desktop', 'package.json'), 'utf8')) as { version: string }

const OPAQUE = 250

// macOS draws a wider shadow round the active window, so the window is found by its opaque pixels, not by trimming.
const windowOf = async (png: Buffer) => {
  const { data, info } = await sharp(png).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  let left = info.width
  let top = info.height
  let right = -1
  let bottom = -1
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if ((data[y * info.width + x] ?? 0) < OPAQUE) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < left || bottom < top) throw new Error('the capture has no opaque window')
  let corner = 0
  while ((data[(top + corner) * info.width + left + corner] ?? 0) < OPAQUE) corner += 1
  const bounds = { left, top, width: right - left + 1, height: bottom - top + 1 }
  return {
    png: await sharp(png).extract(bounds).png().toBuffer(),
    width: bounds.width,
    radius: corner / (1 - Math.SQRT1_2)
  }
}

const cropOf = (png: Buffer, box: Box) =>
  sharp(png)
    .extract({
      left: box.x * list.desktop.scale,
      top: box.y * list.desktop.scale,
      width: box.width * list.desktop.scale,
      height: box.height * list.desktop.scale
    })
    .png()
    .toBuffer()

// 2x is twice the widest the page ever shows it, never more than the capture has.
// Kept even so the srcset can state the 2x file's width as exactly twice the 1x.
const write = async (name: string, png: Buffer, display: number): Promise<Size> => {
  const meta = await sharp(png).metadata()
  if (!meta.width || !meta.height) throw new Error(`${name} has no size`)
  const width2x = Math.min(display * 2, meta.width - (meta.width % 2))
  const width1x = width2x / 2
  for (const [scale, width] of [
    ['1x', width1x],
    ['2x', width2x]
  ] as const) {
    const resized = sharp(png).resize({ width })
    await resized
      .clone()
      .avif({ quality: 55, effort: 6 })
      .toFile(join(out, `${name}-${scale}.avif`))
    await resized
      .clone()
      .webp({ quality: 82, alphaQuality: 90 })
      .toFile(join(out, `${name}-${scale}.webp`))
  }
  return { width: width1x, height: Math.round((meta.height * width1x) / meta.width) }
}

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
  const entry: Entry = {
    width: 0,
    height: 0,
    v: createHash('sha256').update(png).digest('hex').slice(0, 8),
    app: desktop.version
  }

  if (shot.device === 'phone') {
    Object.assign(entry, await write(id, png, shot.display))
  } else {
    if (!(await sharp(png).metadata()).hasAlpha) {
      throw new Error(`${id}: no transparency; a desktop capture is the whole window on a transparent ground`)
    }
    const window = await windowOf(png)
    const size = await write(id, shot.crop ? await cropOf(window.png, shot.crop) : window.png, shot.display)
    Object.assign(entry, size)
    if (!shot.crop) entry.radius = Math.round(((window.radius * size.width) / window.width) * 10) / 10
    if (shot.narrow) {
      entry.narrow = await write(`${id}-narrow`, await cropOf(window.png, shot.narrow.crop), shot.narrow.display)
    }
    if (id === 'hero') {
      await sharp(window.png)
        .flatten({ background: '#000000' })
        .resize({ width: 1200, height: 630, fit: 'cover', position: 'top' })
        .jpeg({ quality: 86, mozjpeg: true })
        .toFile(join(web, 'public', 'og.jpg'))
    }
  }

  manifest[id] = entry
  encoded += 1
  console.log(`${id}: ${entry.width}x${entry.height}, AVIF and WebP at 1x and 2x`)
}

const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(manifestFile, `${JSON.stringify(sorted, null, 2)}\n`)
console.log(`${encoded} shot${encoded === 1 ? '' : 's'} encoded; manifest has ${Object.keys(sorted).length}`)
