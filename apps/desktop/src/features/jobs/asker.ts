import { askerName, isFromOutside, isLimited, isSameAsker, strictest } from '@/features/bots/caps'
import type { WorksFor } from '@/features/workspace/types'
import type { Job } from './types'

type Asked = Pick<Job, 'request'>

// Every prompt a job sends says this, also one that sends work back or asks for a review.
export const worksForJob = ({ request }: Asked): WorksFor => (request ? { request } : { by: 'owner' })

export const outsiderOf = (job: Asked) => (isFromOutside(worksForJob(job)) && job.request ? job.request : null)

export const outsiderName = (job: Asked) => {
  const request = outsiderOf(job)
  return request && askerName(request)
}

// The check runs what the agent wrote with all the rights of the owner, which someone else's request does not have.
export const needsYesToCheck = (job: Asked) => isLimited(worksForJob(job))

export const isAskedBy = (job: Asked, turn: WorksFor) => isSameAsker(worksForJob(job), turn)

// A turn for someone else that writes to a job makes it theirs. Nothing an agent does gives it back to the owner.
export const touchedBy = (job: Job, turn: WorksFor): Job => {
  const asked = worksForJob(job)
  const isNewlyTheirs = isFromOutside(turn) && !isFromOutside(asked)
  return { ...job, request: (isNewlyTheirs ? strictest(turn, asked) : strictest(asked, turn)).request ?? null }
}
