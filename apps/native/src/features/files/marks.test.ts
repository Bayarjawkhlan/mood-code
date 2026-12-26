import { describe, expect, it } from 'vitest'

import { fileMarks } from './marks'

describe('fileMarks', () => {
  it('marks a changed file and every folder that holds it', () => {
    const marks = fileMarks([
      { path: 'src/lib/ipc.ts', change: 'modified' },
      { path: 'src/main.tsx', change: 'deleted' },
      { path: 'README.md', change: 'added' }
    ])
    expect([...marks.folders]).toEqual(['src/lib', 'src'])
    expect(marks.files.get('src/main.tsx')).toBe('deleted')
    expect(marks.files.has('src')).toBe(false)
  })
})
