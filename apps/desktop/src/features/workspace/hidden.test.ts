import { describe, expect, it } from 'vitest'
import { hiddenProjects, parseHiddenAt } from './hidden'
import type { Project } from './types'

describe('parseHiddenAt', () => {
  it('reads a time and treats anything else as shown', () => {
    expect(parseHiddenAt(5)).toEqual({ hiddenAt: 5 })
    for (const raw of [undefined, null, true, '5', 0, -1, Number.NaN]) expect(parseHiddenAt(raw)).toEqual({})
  })
})

describe('hiddenProjects', () => {
  it('lists hidden projects by name, without archived ones', () => {
    const projects = [
      { name: 'web', hiddenAt: 1 },
      { name: 'app', hiddenAt: 2 },
      { name: 'shown' },
      { name: 'old', hiddenAt: 3, archived: true }
    ] as unknown as Array<Project>
    expect(hiddenProjects(projects).map((project) => project.name)).toEqual(['app', 'web'])
  })
})
