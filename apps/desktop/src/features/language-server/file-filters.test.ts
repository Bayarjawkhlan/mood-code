import { describe, expect, it } from 'vitest'
import { globPattern, matchesFilters } from './file-filters'

describe('file filters', () => {
  it('reads the patterns servers send', () => {
    const scripts = globPattern('**/*.{ts,js,jsx,tsx,mjs,mts,cjs,cts}')
    expect(scripts.test('/shop/src/cart.ts')).toBe(true)
    expect(scripts.test('/shop/src/cart.rs')).toBe(false)
    expect(scripts.test('/shop/src/cartxts')).toBe(false)
    expect(globPattern('**').test('/shop/src')).toBe(true)
    expect(globPattern('**/*.RS', true).test('/shop/main.rs')).toBe(true)
    expect(globPattern('**/mod[!0-9]?.rs').test('/a/moda1.rs')).toBe(true)
    expect(globPattern('**/mod[!0-9]?.rs').test('/a/mod11.rs')).toBe(false)
  })

  it('tells files from folders and other schemes', () => {
    const filters = [
      { scheme: 'file', pattern: { glob: '**/*.ts', matches: 'file' as const } },
      { scheme: 'file', pattern: { glob: '**', matches: 'folder' as const } },
      { scheme: 'untitled', pattern: { glob: '**' } }
    ]
    expect(matchesFilters(filters, '/shop/cart.ts', false)).toBe(true)
    expect(matchesFilters(filters, '/shop/cart', true)).toBe(true)
    expect(matchesFilters(filters, '/shop/notes.md', false)).toBe(false)
    expect(matchesFilters([{ pattern: { glob: '**/[z-a' } }], '/shop/a', false)).toBe(false)
  })
})
