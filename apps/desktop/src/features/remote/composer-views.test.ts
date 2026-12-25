import '@/lib/test-page'
import { describe, expect, it } from 'vitest'
import type { ComposerCommand } from '@/features/composer/types'
import { composerEntries } from '@/features/threads/composer-entries'
import { matchFiles, plainSlash, slashName, slashProblem, toCommandViews, toQueueViews } from './composer-views'
import { MESSAGE_TEXT_MAX_BYTES } from './constants'

const entries = composerEntries({
  isLocal: true,
  hasSideQuestion: true,
  cli: [
    { name: 'review', description: 'Reviews the diff', argumentHint: '<path>' },
    { name: '/compact', description: '' },
    { name: 'model' },
    { name: 'permissions' },
    { name: 'Effort' },
    { name: 'design-review', description: 'Reviews a design' },
    { name: 'review' }
  ],
  plugins: [{ name: 'notes:standup', description: 'Standup · Notes', insert: () => Promise.resolve('text') }]
})

const isAccepted = (text: string) => slashProblem(text, entries) === null

describe('toCommandViews', () => {
  it('offers the menu of the desktop without the automate, job, model and access entries', () => {
    const views = toCommandViews(entries, new Set(['design-review']))
    expect(views.map(({ name, kind, inserts }) => [name, kind, inserts ?? false])).toEqual([
      ['btw', 'command', false],
      ['review', 'command', false],
      ['compact', 'command', false],
      ['design-review', 'skill', false],
      ['notes:standup', 'command', true]
    ])
    expect(views[1]).toMatchObject({ description: 'Reviews the diff', argumentHint: '<path>' })
    expect(views[2]?.argumentHint).toBeNull()
  })
})

describe('plainSlash', () => {
  it('drops what hides a command from the desktop and leaves other text alone', () => {
    expect(plainSlash(' /btw q')).toBe('/btw q')
    expect(plainSlash('\u200b\n/btw\u200bq')).toBe('/btw q')
    expect(plainSlash('/review\nsrc  main')).toBe('/review\nsrc  main')
    expect(plainSlash('  see a/b')).toBe('  see a/b')
  })
})

describe('slashProblem', () => {
  it('lets through plain text and what the menu lists', () => {
    for (const text of ['fix src/main.rs', 'why does a/b fail?', '/review src', ' \n/compact', '/btw is it done?']) {
      expect(isAccepted(text), text).toBe(true)
    }
  })

  it('refuses what the menu does not list', () => {
    for (const text of [
      '/unknown',
      '/',
      '/ review',
      '/Review',
      '/reviewer',
      '/review/x',
      '/etc/hosts is wrong',
      '//review'
    ]) {
      expect(slashProblem(text, entries)?.isUnknown, text).toBe(true)
    }
  })

  it('refuses model and access commands although the CLI lists them', () => {
    for (const text of ['/model opus', '\u0085/permissions', '\u200b/model', '/MODEL', '/effort high', '/config']) {
      const problem = slashProblem(text, [...entries, { name: 'config' }, { name: 'MODEL' }])
      expect(problem?.isUnknown, text).toBe(false)
    }
    expect(isAccepted('/model\u200b')).toBe(false)
  })

  it('refuses the entries with their own screens, one that inserts text and an empty side question', () => {
    for (const text of ['/automate every day', '/job build it', '/notes:standup', '/btw', '/btw  ']) {
      expect(isAccepted(text), text).toBe(false)
    }
  })

  it('refuses a listed name that hides characters', () => {
    const sneaky: Array<ComposerCommand> = [{ name: 'model\u200b' }, { name: 'a b' }, { name: '' }]
    expect(toCommandViews(sneaky, new Set())).toEqual([])
  })
})

describe('slashName', () => {
  it('reads the first word', () => {
    expect(slashName('/review\tnow')).toBe('review')
    expect(slashName('see /review')).toBeNull()
  })
})

describe('matchFiles', () => {
  const files = ['src/app/main.ts', 'src/app/my file.ts', 'src/lib/apple.ts', 'README.md']

  it('ranks files and their folders and says when it left some out', () => {
    const found = matchFiles(files, 'app', 2)
    expect(found.files.map(({ path, kind }) => [path, kind])).toEqual([
      ['src/app', 'directory'],
      ['src/lib/apple.ts', 'file']
    ])
    expect(found.hasMore).toBe(true)
  })

  it('writes the mention as the desktop does', () => {
    const mentions = new Map(matchFiles(files, '', 50).files.map(({ path, mention }) => [path, mention]))
    expect(mentions.get('src/app')).toBe('@src/app/')
    expect(mentions.get('src/app/my file.ts')).toBe('@"src/app/my file.ts"')
    expect(mentions.size).toBe(7)
  })
})

describe('toQueueViews', () => {
  it('clips a long prompt and counts its images', () => {
    const image = { name: 'a.png', mediaType: 'image/png', dataBase64: 'AA==' }
    const [short, long] = toQueueViews([
      { id: 'a', text: 'go', images: [image], by: 'owner' },
      { id: 'b', text: 'x'.repeat(MESSAGE_TEXT_MAX_BYTES + 1), images: [], by: 'owner' }
    ])
    expect(short).toEqual({ id: 'a', text: 'go', imageCount: 1 })
    expect(long).toMatchObject({ textTruncated: true, imageCount: 0 })
    expect(long?.text).toHaveLength(MESSAGE_TEXT_MAX_BYTES)
  })
})
