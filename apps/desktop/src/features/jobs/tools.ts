import { onJobTool } from '@/features/orchestration/utils'
import type { Thread } from '@/features/workspace/types'
import type { ThreadToolReply } from '@/lib/ipc'
import { readHandInArgs } from './hand-in'
import { refreshNow } from './runner'
import { jobOfThread, useJobs, withEvent } from './store'

const refusal = (text: string): ThreadToolReply => ({ text, isError: true })

const handIn = (caller: Thread, args: Record<string, unknown>): ThreadToolReply => {
  const job = jobOfThread(caller.id)
  if (!job)
    return refusal(
      caller.parent
        ? 'Only the main thread of a job hands it in. Report to your parent thread with thread_report.'
        : 'This thread is not a job on the board, so there is nothing to hand in.'
    )
  const now = Date.now()
  const read = readHandInArgs(args, job.doneWhen, now)
  if ('refusal' in read) return refusal(read.refusal)
  useJobs.getState().change(job.id, (current) => withEvent({ ...current, handIn: read.handIn }, 'handedIn', now, null))
  refreshNow()
  return {
    text: 'Handed in. End your turn now with a short last message; the owner looks at the work next. Do not merge or push.',
    isError: false
  }
}

export const startJobTools = () => onJobTool((caller, _tool, args) => handIn(caller, args))
