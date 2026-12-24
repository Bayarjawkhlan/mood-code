import { describe, expect, it } from 'vitest'
import { linkTargets, openLinkAt } from './completion'

const notes = [
  { path: 'app/notes/deploy', title: 'Deploy steps', label: 'How to ship' },
  { path: 'app/notes/after', title: 'After a deploy', label: 'Checks' },
  { path: 'me/taste', title: 'Taste', label: 'What to deploy when bored' }
]

describe('openLinkAt', () => {
  it('sees a link only while it is being typed', () => {
    expect(openLinkAt('see [[dep')).toEqual({ start: 6, typed: 'dep' })
    expect(openLinkAt('[[')).toEqual({ start: 2, typed: '' })
    for (const text of ['no link', '[[done]] more', '[[a|shown', '[[a#Part', '[x']) expect(openLinkAt(text)).toBeNull()
  })
})

describe('linkTargets', () => {
  it('puts titles that start with the words first and leaves out the note itself', () => {
    expect(linkTargets(notes, 'dep', null).map((note) => note.path)).toEqual([
      'app/notes/deploy',
      'app/notes/after',
      'me/taste'
    ])
    expect(linkTargets(notes, 'dep', 'app/notes/deploy').map((note) => note.path)).toEqual([
      'app/notes/after',
      'me/taste'
    ])
    expect(linkTargets(notes, '', null)).toHaveLength(3)
    expect(linkTargets(notes, 'zzz', null)).toEqual([])
  })
})
