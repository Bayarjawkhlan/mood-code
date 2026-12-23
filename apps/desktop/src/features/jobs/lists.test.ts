import { describe, expect, it } from 'vitest'
import { MAX_TITLE_CHARS } from './constants'
import { jobsInText } from './lists'

describe('jobsInText', () => {
  it('makes a job of each item and keeps what is under it', () => {
    const text = [
      '# Tonight',
      '',
      '- [ ] Dark mode for the settings page',
      '  Use the tokens that exist.',
      '  - [ ] Every page has it',
      '  - [x] No flash on load',
      '* **Export as CSV**: from the menu',
      '1. Fix the login on Safari'
    ].join('\n')
    expect(jobsInText(text)).toEqual([
      {
        title: 'Dark mode for the settings page',
        description: 'Use the tokens that exist.',
        doneWhen: ['Every page has it', 'No flash on load']
      },
      { title: 'Export as CSV from the menu', description: '', doneWhen: [] },
      { title: 'Fix the login on Safari', description: '', doneWhen: [] }
    ])
  })

  it('takes short lines without marks as a list, and leaves prose alone', () => {
    expect(jobsInText('Dark mode\nExport as CSV\r\n\nFix login').map((job) => job.title)).toEqual([
      'Dark mode',
      'Export as CSV',
      'Fix login'
    ])
    expect(jobsInText('The login fails.\nPlease look at it.')).toEqual([])
    expect(jobsInText('Dark mode')).toEqual([])
    expect(jobsInText('- only one item')).toEqual([])
    expect(jobsInText('')).toEqual([])
  })

  it('cuts a very long title and keeps all of it in the description', () => {
    const long = 'word '.repeat(80).trim()
    const [job] = jobsInText(`- ${long}\n- short`)
    expect(job?.title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS)
    expect(job?.description).toBe(long)
  })
})
