import { expect, test } from 'vitest'

import { documentParts } from './document'

const textOf = (source: string) => {
  const [part, ...others] = documentParts(source)
  expect(others).toEqual([])
  return part?.type === 'text' ? part.text : null
}

test('shows a picture of the project in its place and one from the web as its link', () => {
  expect(documentParts('# Title\n\n![Logo](./docs/logo.png "x")\n\nMore')).toEqual([
    { type: 'text', text: '# Title\n' },
    { type: 'image', address: './docs/logo.png', alt: 'Logo' },
    { type: 'text', text: '\nMore' }
  ])
  expect(textOf('![CI](https://a.b/c.svg)')).toBe('[CI](https://a.b/c.svg)')
  expect(textOf('[![CI](https://a.b/c.svg)](https://a.b)')).toBe('[CI](https://a.b)')
})

test('turns the HTML of a README into Markdown and drops the rest', () => {
  const source =
    '<h1 align="center">My <b>app</b></h1>\n<!-- hidden --><script>go()</script>\n<p>One<br>two <a href="https://a.b">site</a></p>'
  expect(textOf(source)).toBe('\n# My **app**\n\n\nOne\ntwo [site](https://a.b)')
  expect(documentParts('<div><img src="logo.png" alt="Logo"></div>')).toEqual([
    { type: 'image', address: 'logo.png', alt: 'Logo' }
  ])
})

test('keeps code as it is written', () => {
  const source = '```html\n<p>- [x] ![a](b.png)</p>\n```'
  expect(textOf(source)).toBe(source)
})

test('shows front matter as code and tasks with their mark', () => {
  expect(textOf('---\ntitle: Hi\n---\n- [x] done\n- [ ] open')).toBe('~~~yaml\ntitle: Hi\n~~~\n- ☑ done\n- ☐ open')
})
