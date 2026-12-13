import { describe, expect, it } from 'vitest'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { ProjectChoice } from '@/features/workspace/types'
import { matchesQuery, moveChoice } from './choices'

const choices = ['a', 'b', NO_PROJECT] as Array<ProjectChoice>

describe('moveChoice', () => {
  it('steps down and up', () => {
    expect(moveChoice(choices, 'a' as ProjectChoice, 1)).toBe('b')
    expect(moveChoice(choices, NO_PROJECT, -1)).toBe('b')
  })

  it('stops at the ends', () => {
    expect(moveChoice(choices, 'a' as ProjectChoice, -1)).toBe('a')
    expect(moveChoice(choices, NO_PROJECT, 1)).toBe(NO_PROJECT)
  })

  it('starts from the first choice when the current one is hidden', () => {
    expect(moveChoice(choices, 'gone' as ProjectChoice, 1)).toBe('a')
  })

  it('keeps the current choice when nothing is listed', () => {
    expect(moveChoice([], NO_PROJECT, 1)).toBe(NO_PROJECT)
  })
})

describe('matchesQuery', () => {
  const project = { name: 'mood-code', path: '/Users/me/projects/mood-code', remotePath: undefined }

  it('matches the name or the folder, ignoring case', () => {
    expect(matchesQuery(project, 'MOOD')).toBe(true)
    expect(matchesQuery(project, 'projects/')).toBe(true)
    expect(matchesQuery(project, 'cors')).toBe(false)
  })

  it('matches everything when the query is blank', () => {
    expect(matchesQuery(project, '  ')).toBe(true)
  })

  it('reads a remote project by its folder on that machine', () => {
    const remote = { name: 'api', path: 'moodenv://studio/x', remotePath: '/srv/api' }
    expect(matchesQuery(remote, 'srv')).toBe(true)
    expect(matchesQuery(remote, 'moodenv')).toBe(false)
  })
})
