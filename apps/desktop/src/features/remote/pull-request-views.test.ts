import { describe, expect, it } from 'vitest'
import type { PrDetail, PrFile } from '@/lib/ipc'
import {
  PULL_REQUEST_PATCHES_MAX_BYTES,
  PULL_REQUEST_PATCH_MAX_BYTES,
  searchText,
  toDetail,
  toFiles,
  toPrAction
} from './pull-request-views'

const file = (path: string, patch: string | null): PrFile => ({
  path,
  previousPath: null,
  status: 'modified',
  additions: 1,
  deletions: 0,
  patch
})

describe('searchText', () => {
  it('quotes labels and adds the author', () => {
    expect(searchText(['bug', 'good first issue'], 'octo-cat')).toBe(
      'label:"bug" label:"good first issue" author:octo-cat'
    )
    expect(searchText([], 'dependabot[bot]')).toBe('author:dependabot[bot]')
    expect(searchText([], null)).toBe('')
  })

  it('refuses text that could widen the search', () => {
    expect(searchText(['x" repo:a/b'], null)).toBeNull()
    expect(searchText(['  '], null)).toBeNull()
    expect(searchText([], 'me repo:a/b')).toBeNull()
    expect(searchText([], '-org:x')).toBeNull()
  })
})

describe('toFiles', () => {
  it('drops a patch over the per-file cap and stops at the total', () => {
    const big = 'x'.repeat(PULL_REQUEST_PATCH_MAX_BYTES + 1)
    const chunk = 'y'.repeat(PULL_REQUEST_PATCH_MAX_BYTES)
    const count = Math.floor(PULL_REQUEST_PATCHES_MAX_BYTES / PULL_REQUEST_PATCH_MAX_BYTES)
    const files = toFiles([
      file('big', big),
      ...Array.from({ length: count }, (_, index) => file(`f${index}`, chunk)),
      file('over', 'z'),
      file('binary', null)
    ])
    expect(files[0]?.patch).toBeNull()
    expect(files.slice(1, count + 1).every((entry) => entry.patch === chunk)).toBe(true)
    expect(files.at(-2)?.patch).toBeNull()
    expect(files.at(-1)?.patch).toBeNull()
  })
})

describe('toDetail', () => {
  it('turns times into milliseconds and lists the allowed merge methods', () => {
    const detail = {
      repo: 'o/r',
      number: 3,
      title: 'T',
      state: 'open',
      url: 'https://github.com/o/r/pull/3',
      author: 'octo',
      createdAt: '2026-12-08T08:50:47Z',
      updatedAt: 'not a date',
      baseRef: 'main',
      headRef: 'feat',
      baseOid: 'a',
      headOid: 'b',
      additions: 1,
      deletions: 2,
      changedFiles: 1,
      body: '',
      labels: [{ name: 'bug', color: 'd73a4a' }],
      reviewers: [],
      checks: [{ name: 'js', workflow: 'CI', state: 'failed', url: null, runId: 7 }],
      review: null,
      timeline: [{ type: 'comment', at: '2026-12-08T08:51:10Z', author: 'x', body: 'hi', url: 'u' }],
      merge: { squash: true, merge: false, rebase: true, deleteBranch: true, canMerge: true },
      viewer: 'octo'
    } satisfies PrDetail
    const view = toDetail(detail, null)
    expect(view.createdAt).toBe(Date.parse('2026-12-08T08:50:47Z'))
    expect(view.updatedAt).toBe(0)
    expect(view.merge.methods).toEqual(['squash', 'rebase'])
    expect(view.checks[0]).toEqual({ name: 'js', workflow: 'CI', state: 'failed', url: null })
    expect(view.activity[0]).toEqual({
      type: 'comment',
      at: Date.parse('2026-12-08T08:51:10Z'),
      author: 'x',
      body: 'hi'
    })
    expect(view.files).toBeNull()
  })
})

it('merges from the phone with this computer’s setting for agent credits', () => {
  const merge = { type: 'merge', method: 'squash', deleteBranch: true } as const
  expect(toPrAction(merge, true)).toEqual({ ...merge, leaveOutCredits: true })
})
