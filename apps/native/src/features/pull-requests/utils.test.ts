import type { PullRequestSummary } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { DEFAULT_FILTERS, isFiltered, listCommand, parsePatch, seenAuthors, seenLabels } from './utils'

const pr = (number: number, author: string | null, labels: string[]): PullRequestSummary => ({
  repo: 'acme/app',
  number,
  title: 'T',
  state: 'open',
  url: '',
  author,
  createdAt: 0,
  updatedAt: 0,
  headRef: 'h',
  baseRef: 'main',
  comments: 0,
  labels: labels.map((name) => ({ name, color: '000000' })),
  checks: null,
  review: null
})

describe('listCommand', () => {
  it('leaves out filters that are not set', () => {
    expect(listCommand(DEFAULT_FILTERS, null)).toEqual({ type: 'listPullRequests', state: 'open', scope: 'all' })
  })

  it('sends a picked label, author, project and the cursor', () => {
    const filters = { ...DEFAULT_FILTERS, label: 'bug', author: 'octo', projectId: 'p1', state: 'merged' as const }
    expect(listCommand(filters, 'c1')).toEqual({
      type: 'listPullRequests',
      state: 'merged',
      scope: 'all',
      labels: ['bug'],
      author: 'octo',
      projectIds: ['p1'],
      after: 'c1'
    })
    expect(isFiltered(filters)).toBe(true)
    expect(isFiltered(DEFAULT_FILTERS)).toBe(false)
  })
})

describe('menu options', () => {
  it('collects labels and authors and keeps the pick', () => {
    const list = [pr(1, 'zed', ['ui', 'bug']), pr(2, null, ['bug'])]
    expect(seenLabels(list, 'docs')).toEqual(['bug', 'docs', 'ui'])
    expect(seenAuthors(list, 'me', null)).toEqual(['me', 'zed'])
  })
})

describe('parsePatch', () => {
  it('numbers old and new lines across hunks', () => {
    const lines = parsePatch('@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n@@ -10 +10,2 @@\n x\n+y')
    expect(lines).toEqual([
      { kind: 'hunk', text: '@@ -1,2 +1,2 @@' },
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'remove', text: 'b', oldLine: 2, newLine: null },
      { kind: 'add', text: 'c', oldLine: null, newLine: 2 },
      { kind: 'hunk', text: '@@ -10 +10,2 @@' },
      { kind: 'context', text: 'x', oldLine: 10, newLine: 10 },
      { kind: 'add', text: 'y', oldLine: null, newLine: 11 }
    ])
  })
})
