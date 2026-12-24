import { describe, expect, it } from 'vitest'
import type { JobRisk } from '@/lib/ipc'
import { aChange, aJob } from './fixtures'
import { canFlipKind, guessKind, kindOfFiles, withKind } from './kinds'

const told = (title: string, description = '') => guessKind({ title, description, quote: null })

const QUESTIONS: ReadonlyArray<[title: string, description?: string]> = [
  [
    'Connection',
    'Is it possible to connect Linear, Slack and other task managers to the jobs board, so new jobs can be made from their issues? Find out how.'
  ],
  [
    'Connection',
    'Do a deep research using /deep-research skill and find is this project can connect linear or slack or whatever task manager application then get a task and add job to jobs'
  ],
  ['Voice', 'Quick research on how Orca records, then make a list'],
  ['Research connecting task managers to the jobs board'],
  ['Research: Slack Socket Mode'],
  ['Find out why the build is slow'],
  ['Compare Zustand and Jotai for our stores'],
  ['Explain how the landing branch works'],
  ['Why does the terminal flicker on resize?'],
  ['Is it possible to run the phone app without a relay?'],
  ['How does Orca detect the language of a file?'],
  ['Which chart library is the smallest?'],
  ['What are the limits of the GitHub API'],
  ['Look into other voice models'],
  ['Investigate the memory use of the editor'],
  ['Should we move to pnpm catalogs?'],
  ['Evaluate Tauri mobile against Expo'],
  ['Pros and cons of SQLite for the state file'],
  ['Analyse the start time of the app'],
  ['Notarization', 'Explain what Apple checks and how long it takes.'],
  ['Voice input', 'Please compare the three models that run on this machine.'],
  ['Make a list of all commands that write files', 'What are they and who calls them?']
]

const CHANGES: ReadonlyArray<[title: string, description?: string]> = [
  ['Fix the login'],
  ['Dark mode for the settings page'],
  ['Add a button that explains why a job waits'],
  ['Rename Thread to Chat in the sidebar'],
  ['Remove the old onboarding'],
  ['Update the README'],
  ['Please add Mongolian to the language list'],
  ['Can you make the sidebar narrower?'],
  ['The cursor jumps when I paste'],
  ['Crash on start', 'The app closes. This is why users leave.'],
  ['Find out why the build is slow and fix it'],
  ['Compare the two parsers', 'Then remove the slower one.'],
  ['Parser', 'Do some research on fast parsers and then rewrite ours'],
  ['Research page', 'Research page for the website with a list of papers. Add it to the menu.'],
  ['Slow search', 'Investigate where the time goes. Add an index if it helps.'],
  ['Refactor how the runner starts jobs'],
  ['Show what is new after an update'],
  ['Support Windows paths'],
  ['Write tests for the parser'],
  ['Error message when Git is missing'],
  ['Bump Tauri to the next minor'],
  ['We need to move the check settings']
]

describe('the guess', () => {
  it('knows a question from a change in 44 jobs', () => {
    expect(QUESTIONS.length + CHANGES.length).toBe(44)
    expect(QUESTIONS.filter(([title, description]) => told(title, description) !== 'research')).toEqual([])
    expect(CHANGES.filter(([title, description]) => told(title, description) !== 'code')).toEqual([])
  })

  it('reads the text that came with the job when it has no description of its own', () => {
    const quote = { label: 'issue #4', url: null, text: 'Explain the limits.' }
    expect(guessKind({ title: 'Limits', description: '', quote })).toBe('research')
  })

  it('leaves alone what the user set, and guesses the rest again', () => {
    const draft = aJob('a', { title: 'Why is it slow?', kind: 'code' })
    expect(withKind({ ...draft, kindBy: 'user' }).kind).toBe('code')
    expect(withKind({ ...draft, kindBy: 'files' })).toMatchObject({ kind: 'research', kindBy: 'guess' })
  })

  it('can be flipped only before the start, and only where the kind decides anything', () => {
    const job = aJob('a', { recipe: 'auto' })
    expect(canFlipKind(job)).toBe(true)
    expect(canFlipKind({ ...job, startedAt: 1 })).toBe(false)
    expect(canFlipKind({ ...job, recipe: 'factory' })).toBe(false)
  })
})

describe('what the files say', () => {
  const kind = (
    patch: Parameters<typeof aChange>[0],
    found: ReadonlyArray<JobRisk> | null = [],
    hadObjection = false
  ) => kindOfFiles(aChange(patch), { found, hadObjection })

  it('is a small change up to 50 lines in 3 files, and not one more', () => {
    expect(kind({ fileCount: 3, added: 30, removed: 20 })).toBe('small')
    expect(kind({ fileCount: 3, added: 31, removed: 20 })).toBe('code')
    expect(kind({ fileCount: 4, added: 1, removed: 0 })).toBe('code')
    expect(kind({ fileCount: 0, added: 0, removed: 0 })).toBe('research')
  })

  it('is code when a risk rule finds something, or when nobody could ask the rules', () => {
    const short = { fileCount: 1, added: 1, removed: 0 }
    expect(kind(short, [{ rule: 'ci', path: '.github/ci.yml', count: 1 }])).toBe('code')
    expect(kind(short, null)).toBe('code')
    const inputs = [{ path: 'package.json', why: 'script' as const, detail: null }]
    expect(kind({ ...short, inputs })).toBe('code')
  })

  it('stays code once a reviewer objected, however little is left of the change', () => {
    expect(kind({ fileCount: 1, added: 1, removed: 0 }, [], true)).toBe('code')
    expect(kind({ fileCount: 0, added: 0, removed: 0 }, [], true)).toBe('code')
  })
})
