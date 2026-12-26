import type { ThreadActions } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { promptOptions, rewoundDraft } from './prompt-options'

const thread = (patch: Partial<ThreadActions> = {}): ThreadActions => ({
  rename: true,
  pin: true,
  fork: true,
  forkFromPrompt: true,
  rewind: 'chat',
  ...patch
})

const all = { rewind: true, restoreFiles: true, fork: true }

describe('promptOptions', () => {
  it('offers what both the thread and the prompt allow', () => {
    expect(promptOptions(thread(), all, false)).toEqual(['rewind', 'rewindFiles', 'fork'])
    expect(promptOptions(thread(), { ...all, restoreFiles: false, fork: false }, false)).toEqual(['rewind'])
    expect(promptOptions(thread({ forkFromPrompt: false, rewind: 'none' }), all, false)).toEqual([])
  })

  it('offers only the files when the agent keeps its conversation', () => {
    expect(promptOptions(thread({ rewind: 'filesOnly' }), { ...all, rewind: false }, false)).toEqual(['files', 'fork'])
  })

  it('keeps only the fork while a turn runs, and nothing for an older desktop', () => {
    expect(promptOptions(thread(), all, true)).toEqual(['fork'])
    expect(promptOptions(undefined, all, false)).toEqual([])
    expect(promptOptions(thread(), undefined, false)).toEqual([])
  })
})

describe('rewoundDraft', () => {
  const image = { name: 'a.jpg', mediaType: 'image/jpeg', dataBase64: 'AAAA' }

  it('brings the prompt back with its images and keeps what was typed', () => {
    const prompt = { text: 'Fix it', images: [image], imagesOmitted: 0 }
    expect(rewoundDraft(prompt, { text: '', images: [] })).toEqual({
      text: 'Fix it',
      images: [{ ...image, uri: 'data:image/jpeg;base64,AAAA' }]
    })
    expect(rewoundDraft(prompt, { text: 'and test', images: [] }).text).toBe('Fix it\n\nand test')
  })
})
