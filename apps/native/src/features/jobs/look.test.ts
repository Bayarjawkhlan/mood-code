import type { JobLook, JobLookFacts, JobLoss, JobProof } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { asksNothing, lookButtons, lookLines } from './look'

const proof: JobProof = {
  commit: 'abc123',
  check: 'passed',
  checkText: 'Check passed',
  review: 'passed',
  reviewText: 'Reviewed',
  files: 2,
  added: 3,
  removed: 1
}
const loss: JobLoss = {
  branch: 'job/a',
  uncommitted: 1,
  ignored: 0,
  ignoredAtLeast: false,
  commits: [],
  commitCount: 0,
  sharers: []
}
const merge = {
  action: 'merge' as const,
  proof,
  target: 'main',
  targetCommit: 'fff',
  asIs: false,
  canMerge: true,
  canLetAgentMerge: false,
  commits: 1,
  behind: 0,
  uncommitted: 0,
  conflicts: []
}

const look = (facts: JobLookFacts, lines = 1): JobLook => ({
  id: 'look-1',
  jobId: 'a',
  title: 'Sure?',
  lines: Array.from({ length: lines }, () => ({ text: 'A line', warn: false })),
  facts
})
const acts = (facts: JobLookFacts) => lookButtons(look(facts)).map(({ act }) => act)
const asking = (facts: JobLookFacts) => lookButtons(look(facts)).flatMap(({ key, identity }) => (identity ? [key] : []))

describe('lookButtons', () => {
  it('sends the commit, the target and the warning of the merge that was shown', () => {
    expect(acts(merge)).toEqual([{ type: 'merge', lookId: 'look-1', commit: 'abc123', target: 'main', asIs: false }])
    expect(acts({ ...merge, asIs: true })[0]).toMatchObject({ asIs: true })
  })

  it('offers no merge without a commit or on a conflict, only the agent', () => {
    expect(acts({ ...merge, proof: { ...proof, commit: null } })).toEqual([])
    expect(acts({ ...merge, canMerge: false, canLetAgentMerge: true, conflicts: ['a.ts'] })).toEqual([
      { type: 'letAgentMerge', lookId: 'look-1' }
    ])
  })

  it('offers to delete work only where the desktop has words for it', () => {
    expect(acts({ action: 'stop', loss, worktreeText: null, branchText: null })).toHaveLength(1)
    const both: JobLookFacts = { action: 'stop', loss, worktreeText: 'Files go.', branchText: 'All goes.' }
    expect(acts(both).map((act) => act.type === 'stop' && act.loses)).toEqual([
      'nothing',
      'worktree',
      'worktreeAndBranch'
    ])
    expect(asking(both)).toEqual(['worktree', 'branch'])
    expect(acts({ action: 'throwAway', loss, canThrowAway: false })).toEqual([])
  })

  it('leaves out a line that a button says itself', () => {
    const look: JobLook = {
      id: 'look-1',
      jobId: 'job-1',
      title: 'Stop?',
      lines: [
        { text: 'Its agent stops.', warn: false },
        { text: 'Files go.', warn: false }
      ],
      facts: { action: 'stop', loss, worktreeText: 'Files go.', branchText: null }
    }
    expect(lookLines(look).map((line) => line.text)).toEqual(['Its agent stops.'])
  })

  it('keeps starting as my own apart, and asks who holds the phone for it', () => {
    const facts: JobLookFacts = {
      action: 'start',
      canStart: true,
      canStartAsMine: true,
      askedBy: { name: 'ana-k', access: 'supervised', url: null },
      textBy: null
    }
    expect(acts(facts).map(({ type }) => type)).toEqual(['start', 'startAsMine'])
    expect(asking(facts)).toEqual(['startAsMine'])
    expect(acts({ ...facts, canStart: false })).toEqual([])
  })

  it('asks who holds the phone for a delete only when a report goes with it', () => {
    expect(asking({ action: 'delete', reportChars: null, waiting: [] })).toEqual([])
    expect(asking({ action: 'delete', reportChars: 900, waiting: [] })).toEqual(['delete'])
  })

  it('knows a finish that needs no question', () => {
    const facts: JobLookFacts = { action: 'finish', proof, merged: true, loss: null, deleteWorkText: null }
    expect(asksNothing(look(facts, 0))).toBe(true)
    expect(asksNothing(look(facts, 1))).toBe(false)
    expect(asksNothing(look({ ...facts, deleteWorkText: 'Also delete' }, 0))).toBe(false)
  })
})
