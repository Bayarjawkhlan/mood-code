import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

type Server = {
  ROUTES: Array<string>
  pageMeta: (pathname: string) => { title: string; description: string }
  render: (url: string) => Promise<{ html: string; status: number }>
}

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(web, 'dist')
const ssr = join(web, 'dist-ssr')
// The production origin is not fixed yet; without it, pages skip the canonical link and the absolute share image.
const SITE_URL = process.env.SITE_URL?.replace(/\/$/, '')

const server = (await import(pathToFileURL(join(ssr, 'entry-server.js')).href)) as Server
const template = readFileSync(join(dist, 'index.html'), 'utf8')
// The font is only found once the CSS has loaded; preloading it lets the first text paint in Geist without a swap.
const font = readdirSync(join(dist, 'assets')).find((file) => /^geist-latin-wght-normal-.*\.woff2$/.test(file))
if (!font) throw new Error('Geist font file not found in the client build')
const fontPreload = `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin />`

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Cloudflare Pages serves `download.html` at `/download` without a trailing-slash redirect; `vite preview` does too.
const fileFor = (route: string) => (route === '/' ? 'index.html' : `${route.slice(1)}.html`)

for (const route of server.ROUTES) {
  const rendered = await server.render(route)
  const { status } = rendered
  // renderToString puts React's preload hints for images before the app; left in #root they break hydration.
  const hints = rendered.html.match(/^(<link [^>]*>)+/)?.[0] ?? ''
  const html = rendered.html.slice(hints.length)
  const isNotFound = route === '/404'
  if (isNotFound !== (status === 404)) throw new Error(`${route} rendered with status ${status}`)
  const { title, description } = server.pageMeta(route)
  const head = [
    `<meta name="description" content="${escape(description)}" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    `<meta property="og:type" content="website" />`,
    fontPreload,
    ...(SITE_URL
      ? [
          `<meta property="og:image" content="${SITE_URL}/og.jpg" />`,
          `<meta name="twitter:card" content="summary_large_image" />`,
          ...(isNotFound ? [] : [`<link rel="canonical" href="${SITE_URL}${route}" />`])
        ]
      : []),
    ...(hints ? [hints] : [])
  ].join('\n    ')
  const page = template
    .replace(/<title>.*<\/title>/, () => `<title>${escape(title)}</title>`)
    .replace('<!--head-->', () => head)
    .replace('<!--app-->', () => html)
  const file = join(dist, fileFor(route))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, page)
  console.log(`${route} -> ${fileFor(route)}`)
}

rmSync(ssr, { recursive: true, force: true })
