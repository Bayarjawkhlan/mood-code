import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '..', '..')
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
if (!existsSync(chrome)) throw new Error(`Chrome not found at ${chrome}; set CHROME to its binary`)

const temp = mkdtempSync(join(tmpdir(), 'mood-og-'))
const png = join(temp, 'og.png')
try {
  execFileSync(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    // The card loads its font and images from file:// paths, which Chrome blocks for fonts without this.
    '--allow-file-access-from-files',
    '--force-device-scale-factor=2',
    '--window-size=1200,630',
    '--virtual-time-budget=3000',
    `--user-data-dir=${join(temp, 'profile')}`,
    `--screenshot=${png}`,
    pathToFileURL(join(here, 'card.html')).href
  ])
  await sharp(png)
    .resize({ width: 1200, height: 630 })
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(join(web, 'public', 'og.jpg'))
  console.log('public/og.jpg: 1200x630')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
