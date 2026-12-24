import { expect, it } from 'vitest'
import { answerOfApproval, coordinatorAnswer, recordAnswer } from './answers'

it('keeps who answered a request, per thread, until the id is used again', () => {
  recordAnswer('a', '1', { by: 'agent', decision: 'once', title: 'Lead' })
  recordAnswer('b', '1', { by: 'user', decision: 'deny' })
  expect(coordinatorAnswer('a', '1')?.title).toBe('Lead')
  expect(coordinatorAnswer('b', '1')).toBeNull()
  expect(answerOfApproval('b', '1')).toEqual({ by: 'user', decision: 'deny' })
  recordAnswer('a', '1', null)
  expect(answerOfApproval('a', '1')).toBeUndefined()
})
