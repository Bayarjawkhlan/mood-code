import { describe, expect, it } from 'vitest'
import { formatSize, worktreeSlug } from './names'

describe('worktreeSlug', () => {
  it('keeps the first words of the prompt as lowercase ASCII', () => {
    expect(worktreeSlug('Fix the Login bug on Safari, please', 'ab12-cd')).toBe('fix-the-login-bug-on-ab12')
  })

  it('drops accents and symbols', () => {
    expect(worktreeSlug('Café: «über» résumé!', 'zz99')).toBe('cafe-uber-resume-zz99')
  })

  it('falls back when the prompt has no usable words', () => {
    expect(worktreeSlug('日本語 🚀', '1a2b3c')).toBe('thread-1a2b')
  })

  it('never ends the words with a dash after cutting', () => {
    const slug = worktreeSlug('a'.repeat(39) + ' bb', 'ffff')
    expect(slug).toBe(`${'a'.repeat(39)}-ffff`)
  })
})

describe('formatSize', () => {
  it('scales bytes to a short unit', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(250 * 1024 * 1024)).toBe('250 MB')
  })
})
