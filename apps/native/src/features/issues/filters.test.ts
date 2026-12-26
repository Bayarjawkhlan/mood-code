import type { IssueSources } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { DEFAULT_FILTERS, forSource, issueFilter, parseRef, parseSource, refParams, usualSource } from './filters'

const sources: IssueSources = {
  repos: [{ projectId: 'p1', repo: 'acme/app' }],
  githubProblem: null,
  teams: [{ id: 't1', key: 'LED', name: 'Ledger', projectId: null }],
  linearProblem: null
}

describe('usualSource', () => {
  it('keeps the source that was open, and takes the first one otherwise', () => {
    expect(usualSource(sources, 'linear:t1')).toBe('linear:t1')
    expect(usualSource(sources, 'github:gone')).toBe('github:p1')
    expect(usualSource({ ...sources, repos: [], teams: [] }, null)).toBeNull()
  })
})

describe('forSource', () => {
  it('drops what the other place does not know', () => {
    const linear = { ...DEFAULT_FILTERS, source: 'linear:t1', status: 'backlog' as const }
    expect(forSource(linear, 'github:p1')).toMatchObject({ source: 'github:p1', status: 'open' })
    const github = { ...DEFAULT_FILTERS, source: 'github:p1', sort: 'comments' as const, label: 'bug' }
    expect(forSource(github, 'linear:t1')).toMatchObject({ sort: 'newest', label: null })
  })
})

describe('issueFilter', () => {
  it('sends only what is set', () => {
    expect(issueFilter(DEFAULT_FILTERS)).toEqual({ status: 'open', sort: 'newest' })
    expect(issueFilter({ ...DEFAULT_FILTERS, who: 'assigned', label: 'bug', search: ' csv ' })).toEqual({
      status: 'open',
      sort: 'newest',
      assignedToMe: true,
      labels: ['bug'],
      search: 'csv'
    })
  })
})

describe('refs and sources in a route', () => {
  it('come back as they went', () => {
    const github = { type: 'github' as const, projectId: 'p1', number: 12 }
    const linear = { type: 'linear' as const, id: 'abc' }
    expect(parseRef(refParams(github))).toEqual(github)
    expect(parseRef(refParams(linear))).toEqual(linear)
    expect(parseRef({ projectId: 'p1', number: 'x' })).toBeNull()
    expect(parseSource('github:p1')).toEqual({ type: 'github', projectId: 'p1' })
    expect(parseSource('elsewhere')).toBeNull()
  })
})
