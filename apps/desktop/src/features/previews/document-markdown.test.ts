import { describe, expect, it } from 'vitest'
import { localLink, withFrontMatterShown } from './document-markdown'

describe('withFrontMatterShown', () => {
  it('shows the fields at the top as code', () => {
    expect(withFrontMatterShown('---\ntitle: Hi\n---\n# Text')).toBe('~~~yaml\ntitle: Hi\n~~~\n# Text')
  })

  it('leaves a rule further down alone, and drops an empty block', () => {
    expect(withFrontMatterShown('# Text\n\n---\na\n---\n')).toBe('# Text\n\n---\na\n---\n')
    expect(withFrontMatterShown('---\n\n---\nText')).toBe('Text')
  })
})

describe('localLink', () => {
  it('follows a link from the folder of the document', () => {
    expect(localLink('../src/a%20b.ts#L12', '/p/docs', '/p')).toEqual({ path: '/p/src/a b.ts', line: 12 })
    expect(localLink('./img/x.png?raw=1', '/p/docs', '/p')).toEqual({ path: '/p/docs/img/x.png', line: null })
  })

  it('starts at the project for a leading slash', () => {
    expect(localLink('/LICENSE', '/p/docs', '/p')?.path).toBe('/p/LICENSE')
    expect(localLink('/LICENSE', '/p/docs', null)?.path).toBe('/p/docs/LICENSE')
  })

  it('is null for the web, for headings and for text that cannot be read', () => {
    for (const href of ['https://a.b', '//a.b/c', 'mailto:a@b', '#top', '', '%E0%A4%A'])
      expect(localLink(href, '/p', '/p')).toBeNull()
  })
})
