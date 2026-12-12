import { describe, expect, it } from 'vitest'
import { shortPath, splitFrontMatter } from './filter'

describe('splitFrontMatter', () => {
  it('separates the front matter from the body', () => {
    expect(splitFrontMatter('---\nname: pdf\ndescription: x\n---\n# PDF\n')).toEqual({
      frontMatter: 'name: pdf\ndescription: x',
      body: '# PDF\n'
    })
    expect(splitFrontMatter('# No front matter')).toEqual({ frontMatter: null, body: '# No front matter' })
  })
})

describe('shortPath', () => {
  it('replaces the home folder with ~', () => {
    expect(shortPath('/Users/me/.agents/skills', '/Users/me')).toBe('~/.agents/skills')
    expect(shortPath('/Users/meme/x', '/Users/me')).toBe('/Users/meme/x')
  })
})
