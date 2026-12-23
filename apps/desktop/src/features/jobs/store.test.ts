import '@/lib/page-stub'
import { beforeEach, expect, it } from 'vitest'
import { aJob } from './fixtures'
import { PERSISTED_JOB_KEYS, hydrateJobs, jobsSnapshot, useJobs } from './store'

const empty = useJobs.getState()

beforeEach(() => useJobs.setState(empty, true))

const reopenApp = () => {
  const disk = JSON.stringify(jobsSnapshot())
  useJobs.setState(empty, true)
  hydrateJobs(JSON.parse(disk), ['p1'], [])
}

it('saves by itself whatever it writes to the disk', () => {
  const { working: _derived, ...saved } = jobsSnapshot()
  expect(Object.keys(saved).toSorted()).toEqual([...PERSISTED_JOB_KEYS].toSorted())
})

it('keeps a half-written job through a quit', () => {
  const saved = aJob('x', { title: 'Half' })
  useJobs.getState().openEditor({ jobId: null, draft: saved, saved })
  useJobs.getState().changeDraft({ title: 'Half a tit', doneWhen: [{ id: 'c', text: 'It is whole' }] })
  reopenApp()
  expect(useJobs.getState().editor).toMatchObject({
    jobId: null,
    draft: { title: 'Half a tit', doneWhen: [{ text: 'It is whole' }] },
    saved: { title: 'Half' }
  })
})

it('keeps an edit of a job, and makes it a new one when the job is gone', () => {
  useJobs.getState().add([aJob('a', { title: 'Old' })])
  const saved = aJob('a', { title: 'Old' })
  useJobs.getState().openEditor({ jobId: 'a', draft: saved, saved })
  useJobs.getState().changeDraft({ description: 'More words' })
  reopenApp()
  expect(useJobs.getState().editor).toMatchObject({ jobId: 'a', draft: { title: 'Old', description: 'More words' } })
  useJobs.setState({ jobs: [] })
  reopenApp()
  expect(useJobs.getState().editor).toMatchObject({ jobId: null, draft: { description: 'More words' } })
})

it('keeps text that was typed but not sent, for as long as its job is there', () => {
  useJobs.getState().add([aJob('a')])
  const { setDraft } = useJobs.getState()
  setDraft('quickAdd', 'Fix the')
  setDraft('reopen:a', 'The button')
  setDraft('reopen:gone', 'x')
  reopenApp()
  expect(useJobs.getState().drafts).toEqual({ quickAdd: 'Fix the', 'reopen:a': 'The button' })
  setDraft('quickAdd', '')
  expect(useJobs.getState().drafts).toEqual({ 'reopen:a': 'The button' })
})
