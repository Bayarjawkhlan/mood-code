import { describe, expect, it } from 'vitest'

import { childPath, crumbs, matchFolders, shownPath } from '@/features/projects/folders'

describe('folder paths', () => {
  it('go down from home and back up', () => {
    const path = childPath(childPath('', 'code'), 'my app')
    expect(path).toBe('code/my app')
    expect(crumbs(path)).toEqual([
      { name: 'code', path: 'code' },
      { name: 'my app', path: 'code/my app' }
    ])
    expect(crumbs('')).toEqual([])
  })

  it('are shown from the home folder', () => {
    expect(shownPath('')).toBe('~')
    expect(shownPath('code/app')).toBe('~/code/app')
  })
})

describe('matchFolders', () => {
  const folders = ['my-api', 'api', 'site', 'API-old'].map((name) => ({ name }))

  it('puts names that start with the text first and keeps the order otherwise', () => {
    expect(matchFolders(folders, ' api ').map(({ name }) => name)).toEqual(['api', 'API-old', 'my-api'])
  })

  it('shows all without a text', () => {
    expect(matchFolders(folders, ' ')).toEqual(folders)
  })
})
