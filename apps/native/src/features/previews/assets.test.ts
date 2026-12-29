import { expect, test } from 'vitest'

import { besideFile, inlineModel, inlinePage, withoutNetwork } from './assets'

const FILES: Record<string, string> = {
  'site/style.css': 'body { background: url(img/bg.png) } p { background: url("https://a.b/c.png") }',
  'site/img/bg.png': 'bg',
  'site/app.js': 'go()',
  'site/scene.bin': 'bin'
}

const read = (path: string) => Promise.resolve(path in FILES ? btoa(FILES[path] ?? '') : null)

test('finds a file beside the page, and nothing on the web or outside the project', () => {
  expect(besideFile('./a%20b.png?v=1', 'site/index.html')).toBe('site/a b.png')
  expect(besideFile('../logo.svg', 'site/index.html')).toBe('logo.svg')
  expect(besideFile('/logo.svg', 'site/index.html')).toBe('logo.svg')
  for (const address of ['https://a.b/c', '//a.b/c', 'data:image/png,x', '#top', '', '../../secret', '%E0%A4%A'])
    expect(besideFile(address, 'site/index.html')).toBeNull()
})

test('puts scripts, styles and the pictures those styles name into the page', async () => {
  const page =
    '<link rel="stylesheet" href="style.css"><script src=\'app.js\'></script><img src=missing.png><a href="app.js">x</a>'
  const inlined = await inlinePage(page, 'site/index.html', read)
  expect(inlined).toContain(`<script src="data:text/javascript;base64,${btoa('go()')}">`)
  expect(inlined).toContain('<img src=missing.png>')
  expect(inlined).toContain('<a href="app.js">')
  const css = atob(/data:text\/css;base64,([^"]+)/.exec(inlined)?.[1] ?? '')
  expect(css).toContain(`url("data:image/png;base64,${btoa('bg')}")`)
  expect(css).toContain('url("https://a.b/c.png")')
})

test('puts the network rule after the doctype and before the page', () => {
  expect(withoutNetwork('<!doctype html><html>')).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy"/)
  expect(withoutNetwork('<p>hi</p>')).toMatch(/^<meta [^>]+><p>hi/)
})

test('puts the files a model names into it, and leaves broken text alone', async () => {
  const model = JSON.stringify({ buffers: [{ uri: 'scene.bin' }, {}], images: [{ uri: 'data:image/png;base64,AA' }] })
  expect(JSON.parse(await inlineModel(model, 'site/scene.gltf', read))).toEqual({
    buffers: [{ uri: `data:application/octet-stream;base64,${btoa('bin')}` }, {}],
    images: [{ uri: 'data:image/png;base64,AA' }]
  })
  expect(await inlineModel('{', 'site/scene.gltf', read)).toBe('{')
})
