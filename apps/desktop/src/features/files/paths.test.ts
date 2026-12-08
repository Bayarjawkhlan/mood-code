import { describe, expect, it } from 'vitest'
import { isInside, keysOutside, movedKeys, movedPath, relativeTo, stemLength } from './paths'

describe('isInside', () => {
  it('matches the folder itself and what is below it, not a sibling sharing its prefix', () => {
    expect(isInside('/p/src', '/p/src')).toBe(true)
    expect(isInside('/p/src', '/p/src/a.ts')).toBe(true)
    expect(isInside('/p/src/', '/p/src/a.ts')).toBe(true)
    expect(isInside('/p/src', '/p/src-old/a.ts')).toBe(false)
  })
})

describe('relativeTo', () => {
  it('is empty for the root and drops the root and its slash otherwise', () => {
    expect(relativeTo('/p', '/p')).toBe('')
    expect(relativeTo('/p', '/p/src/a.ts')).toBe('src/a.ts')
    expect(relativeTo('/p/', '/p/src')).toBe('src')
  })
})

describe('movedPath', () => {
  const moves = [{ from: '/p/src', to: '/p/lib/src' }]

  it('follows a moved item and everything inside it', () => {
    expect(movedPath('/p/src', moves)).toBe('/p/lib/src')
    expect(movedPath('/p/src/a/b.ts', moves)).toBe('/p/lib/src/a/b.ts')
  })

  it('leaves other paths alone', () => {
    expect(movedPath('/p/src-old/a.ts', moves)).toBe('/p/src-old/a.ts')
    expect(movedPath('/p/README.md', moves)).toBe('/p/README.md')
  })
})

describe('movedKeys and keysOutside', () => {
  const record = { '/p/src': true, '/p/src/a': true, '/p/docs': false }

  it('renames the keys of moved folders', () => {
    expect(movedKeys(record, [{ from: '/p/src', to: '/p/app' }])).toEqual({
      '/p/app': true,
      '/p/app/a': true,
      '/p/docs': false
    })
  })

  it('drops the keys of removed folders', () => {
    expect(keysOutside(record, ['/p/src'])).toEqual({ '/p/docs': false })
  })
})

describe('stemLength', () => {
  it('selects a file name up to its last dot', () => {
    expect(stemLength('main.test.ts', false)).toBe('main.test'.length)
    expect(stemLength('Makefile', false)).toBe('Makefile'.length)
  })

  it('selects all of a dotfile or a folder name', () => {
    expect(stemLength('.env', false)).toBe('.env'.length)
    expect(stemLength('v1.2', true)).toBe('v1.2'.length)
  })
})
