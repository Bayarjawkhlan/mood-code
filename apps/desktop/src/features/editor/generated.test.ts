import { describe, expect, it } from 'vitest'
import { hasGeneratedName, startsClosed } from './generated'

describe('generated files', () => {
  it('knows lock files and minified files by name', () => {
    for (const path of [
      'pnpm-lock.yaml',
      'a/Cargo.lock',
      'C:\\x\\yarn.lock',
      'dist/app.min.js',
      'app.js.map',
      'go.sum'
    ])
      expect(hasGeneratedName(path)).toBe(true)
    for (const path of ['src/lock.ts', 'locks.md', 'min.js', 'src/admin.css', 'package.json', 'map.ts'])
      expect(hasGeneratedName(path)).toBe(false)
  })

  it('closes by the setting', () => {
    expect(startsClosed('open', 'yarn.lock', 9000)).toBe(false)
    expect(startsClosed('closed', 'a.ts', 1)).toBe(true)
    expect(startsClosed('generated', 'yarn.lock', 1)).toBe(true)
    expect(startsClosed('generated', 'a.ts', 501)).toBe(true)
    expect(startsClosed('generated', 'a.ts', 500)).toBe('ask')
  })
})
