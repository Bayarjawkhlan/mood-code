import { describe, expect, it } from 'vitest'
import { findPullRequests, mentionsPullRequest, samePullRequest } from './links'

const REPOS = ['Bayarjawkhlan/mood-code', 'acme/app']

describe('findPullRequests', () => {
  it('finds a pull request in a reply', () => {
    expect(findPullRequests('Opened https://github.com/Bayarjawkhlan/mood-code/pull/3 for review.', REPOS)).toEqual([
      { repo: 'Bayarjawkhlan/mood-code', number: 3, url: 'https://github.com/Bayarjawkhlan/mood-code/pull/3' }
    ])
  })

  it('finds one in command output', () => {
    const output = 'Creating pull request for feat/x into main in acme/app\n\nhttps://github.com/acme/app/pull/12\n'
    expect(findPullRequests(output, REPOS).map((pr) => pr.number)).toEqual([12])
  })

  it('keeps only the repositories of the thread project', () => {
    expect(findPullRequests('See https://github.com/cli/cli/pull/15281', REPOS)).toEqual([])
    expect(findPullRequests('https://github.com/acme/app-other/pull/1', REPOS)).toEqual([])
  })

  it('matches the repository case-insensitively and uses its own spelling', () => {
    expect(findPullRequests('https://github.com/bayarjawkhlan/MOOD-CODE/pull/3', REPOS)).toEqual([
      { repo: 'Bayarjawkhlan/mood-code', number: 3, url: 'https://github.com/Bayarjawkhlan/mood-code/pull/3' }
    ])
  })

  it('dedupes repeated links', () => {
    const text = [
      'https://github.com/acme/app/pull/7',
      '[#7](https://github.com/acme/app/pull/7)',
      'https://github.com/acme/app/pull/7/files',
      'https://github.com/acme/app/pull/8'
    ].join(' ')
    expect(findPullRequests(text, REPOS).map((pr) => pr.number)).toEqual([7, 8])
  })

  it('accepts http and www', () => {
    expect(findPullRequests('http://github.com/acme/app/pull/4', REPOS)).toHaveLength(1)
    expect(findPullRequests('https://www.github.com/acme/app/pull/5', REPOS)[0]?.url).toBe(
      'https://github.com/acme/app/pull/5'
    )
  })

  it('accepts trailing paths, anchors and punctuation', () => {
    const text = [
      'https://github.com/acme/app/pull/1/files',
      'https://github.com/acme/app/pull/2/commits/abc',
      'https://github.com/acme/app/pull/3#discussion_r1',
      '(https://github.com/acme/app/pull/4).',
      '<https://github.com/acme/app/pull/5>',
      'https://github.com/acme/app/pull/6?w=1'
    ].join('\n')
    expect(findPullRequests(text, REPOS).map((pr) => pr.number)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('ignores lookalikes', () => {
    const text = [
      'https://github.com/acme/app/pulls',
      'https://github.com/acme/app/issues/3',
      'https://github.com/acme/app/pull/12abc',
      'https://github.com/acme/app/pull/0',
      'https://notgithub.com/acme/app/pull/9',
      'https://github.com.evil.example/acme/app/pull/9'
    ].join(' ')
    expect(findPullRequests(text, REPOS)).toEqual([])
  })
})

describe('samePullRequest', () => {
  it('compares repositories without case', () => {
    expect(samePullRequest({ repo: 'Acme/App', number: 1 }, { repo: 'acme/app', number: 1 })).toBe(true)
    expect(samePullRequest({ repo: 'acme/app', number: 1 }, { repo: 'acme/app', number: 2 })).toBe(false)
  })
})

describe('mentionsPullRequest', () => {
  it('needs a GitHub pull request URL, not github.com anywhere', () => {
    expect(mentionsPullRequest('Opened https://github.com/acme/app/pull/12')).toBe(true)
    expect(mentionsPullRequest('https://evil.example/github.com/acme/app/pull/12')).toBe(false)
    expect(mentionsPullRequest('see github.com/acme/app')).toBe(false)
  })
})
