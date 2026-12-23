import { describe, expect, it } from 'vitest'
import { pickAsked, questionPrompt } from './ask'

const project = (name: string, path: string) => ({ name, path })

describe('pickAsked', () => {
  const teka = project('Teka shop', '/p/teka')
  const one = project('App', '/a/app')
  const two = project('App', '/b/app')
  const folders = { '/p/teka': 'teka', '/a/app': 'app', '/b/app': 'app-2' }
  const all = [teka, one, two]

  it('takes the folder as the Memory block writes it, or the name', () => {
    for (const wanted of ['teka', '[[teka/SOUL]]', ' Teka/SOUL ', 'TEKA SHOP'])
      expect(pickAsked(all, folders, wanted)).toEqual({ project: teka })
    expect(pickAsked(all, folders, 'app')).toEqual({ project: one })
  })

  it('names the folders when two projects share a name', () => {
    const result = pickAsked([one, two], { '/a/app': 'left', '/b/app': 'right' }, 'App')
    expect(result).toMatchObject({ refusal: expect.stringContaining('left, right') as string })
  })
})

describe('questionPrompt', () => {
  it('does without a folder in the vault', () => {
    const input = { caller: { id: 'p', title: 'Build' }, project: project('Teka', '/p/teka'), question: 'Which port?' }
    expect(questionPrompt({ ...input, folder: undefined })).not.toContain('undefined')
    expect(questionPrompt({ ...input, folder: 'teka' })).toContain('scope "teka"')
  })
})
