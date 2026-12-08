import type { GitFileView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { keepChosen, parsePullRequestUrl } from './utils'

const file = (path: string): GitFileView => ({ path, change: 'modified', staged: false, added: 1, removed: 0 })

describe('parsePullRequestUrl', () => {
  it('reads the repository and number from GitHub and Enterprise links', () => {
    expect(parsePullRequestUrl('https://github.com/acme/app/pull/43\n')).toEqual({ repo: 'acme/app', number: 43 })
    expect(parsePullRequestUrl('https://git.example.com/team/site/pull/7')).toEqual({ repo: 'team/site', number: 7 })
  })

  it('refuses anything else', () => {
    expect(parsePullRequestUrl('https://github.com/acme/app/issues/3')).toBeNull()
    expect(parsePullRequestUrl('Created')).toBeNull()
  })
})

describe('keepChosen', () => {
  it('chooses every file the first time', () => {
    expect(keepChosen(null, [file('a'), file('b')], new Set())).toEqual(new Set(['a', 'b']))
  })

  it('keeps unticked files unticked, drops gone ones and ticks new ones', () => {
    const next = keepChosen(new Set(['a', 'gone']), [file('a'), file('b'), file('c')], new Set(['a', 'b', 'gone']))
    expect(next).toEqual(new Set(['a', 'c']))
  })
})
