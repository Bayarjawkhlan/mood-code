import { describe, expect, it } from 'vitest'
import { PREVIEW_KINDS, fileViewOf, hasBothViews, previewKind } from '@mood-code/viewers/kinds'
import type { ChatItem, ToolItem } from '@/features/workspace/types'
import { HTML_SANDBOX, MAX_PREVIEW_CARDS } from './constants'
import { isThreadPage, markdownTitle, mentionedPaths, previewUrl, resolvePreviewPath, turnPreviews } from './detect'

const ROOT = '/work/site'

const prompt = (id: string): ChatItem => ({
  id,
  kind: 'user',
  text: 'Make it',
  images: [],
  messageId: null,
  fileSnapshot: { kind: 'none' }
})

const tool = (id: string, overrides: Partial<ToolItem>): ToolItem => ({
  id,
  kind: 'tool',
  toolId: null,
  name: 'Write',
  detail: '',
  output: 'ok',
  isError: false,
  ...overrides
})

const reply = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', text })

describe('previewKind', () => {
  it('knows the previewable extensions in any case', () => {
    expect(previewKind('/a/page.HTML')).toBe('html')
    expect(previewKind('a.htm')).toBe('html')
    expect(previewKind('logo.svg')).toBe('svg')
    for (const name of ['a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.avif'])
      expect(previewKind(name)).toBe('image')
    expect(previewKind('doc.pdf')).toBe('pdf')
    expect(previewKind('README.md')).toBe('markdown')
    expect(previewKind('notes.markdown')).toBe('markdown')
  })

  it('has no kind for other files and dotfiles', () => {
    expect(previewKind('main.ts')).toBeNull()
    expect(previewKind('.md')).toBeNull()
    expect(previewKind('Makefile')).toBeNull()
  })
})

describe('resolvePreviewPath', () => {
  it('finds what an agent on another computer names, by its folder there', () => {
    const root = 'moodenv://env-1/p1'
    const there = '/Users/sam/site'
    expect(resolvePreviewPath('/Users/sam/site/pages/a.html', root, there)).toBe(`${root}/pages/a.html`)
    expect(resolvePreviewPath('./pages/../b.md:12', root, there)).toBe(`${root}/b.md`)
    expect(resolvePreviewPath('/Users/sam/other/a.html', root, there)).toBeNull()
    expect(resolvePreviewPath('../a.html', root, there)).toBeNull()
  })

  it('resolves relative paths and strips line suffixes', () => {
    expect(resolvePreviewPath('pages/a.html', ROOT)).toBe('/work/site/pages/a.html')
    expect(resolvePreviewPath('./pages/../b.md:12', ROOT)).toBe('/work/site/b.md')
    expect(resolvePreviewPath('file:///work/site/my%20page.html#L3', ROOT)).toBe('/work/site/my page.html')
  })

  it('refuses paths outside the folder, web links and other kinds', () => {
    expect(resolvePreviewPath('/work/other/a.html', ROOT)).toBeNull()
    expect(resolvePreviewPath('../a.html', ROOT)).toBeNull()
    expect(resolvePreviewPath('/work/site-2/a.html', ROOT)).toBeNull()
    expect(resolvePreviewPath('https://example.com/a.html', ROOT)).toBeNull()
    expect(resolvePreviewPath('~/a.html', ROOT)).toBeNull()
    expect(resolvePreviewPath('src/main.ts', ROOT)).toBeNull()
  })

  it('accepts a /private path for a folder stored without it', () => {
    expect(resolvePreviewPath('/private/tmp/t/a.svg', '/tmp/t')).toBe('/tmp/t/a.svg')
  })
})

describe('mentionedPaths', () => {
  it('reads link targets and inline code, not fenced code', () => {
    const text = 'See [the page](invite.html "Invite") and `plan.md`.\n\n```html\n`skip.html`\n```\n'
    expect(mentionedPaths(text)).toEqual(['invite.html', 'plan.md'])
  })
})

describe('turnPreviews', () => {
  it('finds written files and mentioned ones per prompt, deduped in order', () => {
    const items: Array<ChatItem> = [
      reply('lead', 'Before any prompt: `old.html`'),
      prompt('p1'),
      tool('t1', { detail: '/work/site/invite.html' }),
      tool('t2', { name: 'Edit', detail: '/work/site/main.ts' }),
      tool('t3', { name: 'Edit', detail: '/work/site/invite.html' }),
      reply('r1', 'Done: [invite](invite.html) and `notes.md`, also `logo.svg`.'),
      prompt('p2'),
      reply('r2', 'Nothing to show.')
    ]
    const cards = turnPreviews(items, ROOT)
    expect([...cards.keys()]).toEqual(['p1'])
    expect(cards.get('p1')).toEqual([
      { path: '/work/site/invite.html', kind: 'html', version: 2 },
      { path: '/work/site/notes.md', kind: 'markdown', version: 0 },
      { path: '/work/site/logo.svg', kind: 'svg', version: 0 }
    ])
  })

  it('uses edit paths, skips running and failed writes, and splits Codex details', () => {
    const items: Array<ChatItem> = [
      prompt('p1'),
      tool('t1', {
        name: 'apply_patch',
        detail: 'x',
        edits: [{ path: '/work/site/a.png', oldText: null, newText: null }]
      }),
      tool('t2', { detail: '/work/site/running.html', output: null }),
      tool('t3', { detail: '/work/site/failed.html', isError: true }),
      tool('t4', { name: 'edit', detail: '/work/site/b.pdf, /work/site/c.md' }),
      tool('t5', { name: 'Read', detail: '/work/site/read.html' })
    ]
    expect(
      turnPreviews(items, ROOT)
        .get('p1')
        ?.map((ref) => ref.path)
    ).toEqual(['/work/site/a.png', '/work/site/b.pdf', '/work/site/c.md'])
  })

  it('caps the cards and shows none without a folder', () => {
    const many = Array.from({ length: MAX_PREVIEW_CARDS + 3 }, (_, index) =>
      tool(`t${index}`, { detail: `/work/site/${index}.html` })
    )
    const items = [prompt('p1'), ...many]
    expect(turnPreviews(items, ROOT).get('p1')).toHaveLength(MAX_PREVIEW_CARDS)
    expect(turnPreviews(items, null).size).toBe(0)
  })
})

describe('markdownTitle', () => {
  it('takes the first heading outside code', () => {
    expect(markdownTitle('```\n# not this\n```\nIntro\n\n## **Offline** mode ##\n# Later')).toBe('Offline mode')
    expect(markdownTitle('No heading here')).toBeNull()
  })
})

describe('previewUrl', () => {
  it('keeps slashes so relative assets resolve beside the page', () => {
    expect(previewUrl('mood-preview://localhost/', '/a b/site/index.html', 2)).toBe(
      'mood-preview://localhost/a%20b/site/index.html?v=2'
    )
    expect(previewUrl('http://mood-preview.localhost/', 'C:\\w\\a#1.html', 0)).toBe(
      'http://mood-preview.localhost/C%3A/w/a%231.html?v=0'
    )
  })
})

describe('HTML_SANDBOX', () => {
  it('lets scripts run but never gives the page the app origin, popups or navigation', () => {
    const tokens = HTML_SANDBOX.split(/\s+/)
    expect(tokens).toEqual(['allow-scripts'])
    for (const token of ['allow-same-origin', 'allow-top-navigation', 'allow-popups', 'allow-forms', 'allow-modals']) {
      expect(tokens).not.toContain(token)
    }
  })
})

it('shows only HTML as a page of the thread', () => {
  expect(PREVIEW_KINDS.filter(isThreadPage)).toEqual(['html'])
})

describe('fileViewOf', () => {
  it('opens a file rendered until the user picks something else for its kind', () => {
    expect(fileViewOf('/a/README.md', undefined, {})).toBe('rendered')
    expect(fileViewOf('/a/README.md', undefined, { markdown: 'code' })).toBe('code')
    expect(fileViewOf('/a/index.html', undefined, { markdown: 'code' })).toBe('rendered')
  })

  it('lets the choice for one file win', () => {
    expect(fileViewOf('/a/README.md', 'code', { markdown: 'rendered' })).toBe('code')
  })

  it('never leaves a picture without its picture, or source code without its code', () => {
    expect(fileViewOf('/a/logo.png', 'code', { image: 'code' })).toBe('rendered')
    expect(fileViewOf('/a/main.ts', 'rendered', {})).toBe('code')
  })
})

describe('hasBothViews', () => {
  it('is true for files that are text and can be drawn', () => {
    const paths = ['a.md', 'a.html', 'a.svg', 'a.csv', 'a.ipynb', 'a.mmd', 'a.gltf', 'a.obj']
    expect(paths.filter((path) => !hasBothViews(path))).toEqual([])
    expect(['a.glb', 'a.stl', 'a.png', 'a.db', 'a.ts', 'csv', '.md'].filter(hasBothViews)).toEqual([])
  })
})
