import type { Command, ResultFor } from '@mood-code/protocol'
import { usualTimeout } from '@mood-code/protocol/client'

import { isUnanswered, request } from '@/connection/session'
import { holdAct } from '@/lib/held-act'
import { useConnection } from '@/stores/connection'

// The desktop itself takes up to 60 s for what has to ask git, GitHub or Linear first.
export const SLOW_TIMEOUT_MS = 65_000

type OnceCommand = Extract<
  Command,
  {
    type:
      | 'addJobs'
      | 'addJobFollowUps'
      | 'copyJob'
      | 'addJobsFromIssues'
      | 'queueJob'
      | 'undoJobMove'
      | 'actOnJob'
      | 'createAutomation'
      | 'testAutomation'
      | 'duplicateAutomation'
      | 'addJobFromThread'
      | 'mergeWorktree'
  }
>

const RECONNECT_MS = 8000
const randomPart = () => Math.random().toString(36).slice(2, 12)

function connectedAgain(isSame: () => boolean) {
  const isConnected = () => useConnection.getState().status.kind === 'connected'
  if (isConnected()) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const finish = (connected: boolean) => {
      clearTimeout(timer)
      stop()
      resolve(connected)
    }
    const timer = setTimeout(() => finish(false), RECONNECT_MS)
    const stop = useConnection.subscribe(() => {
      if (!isSame()) finish(false)
      else if (isConnected()) finish(true)
    })
  })
}

// Call it once per tap. Asked again with the same id, the desktop gives its first answer and does nothing twice.
export async function requestOnce<C extends OnceCommand>(command: C): Promise<ResultFor<C['type']>> {
  const asked = { ...command, requestId: `${Date.now().toString(36)}-${randomPart()}${randomPart()}` }
  const timeoutMs = Math.max(SLOW_TIMEOUT_MS, usualTimeout(command.type))
  const isSame = holdAct()
  try {
    return await request(asked, timeoutMs)
  } catch (error) {
    // The other computer does not know this id, so it would do the act a second time, and on the wrong machine.
    if (!isUnanswered(error) || !(await connectedAgain(isSame)) || !isSame()) throw error
    return await request(asked, timeoutMs)
  }
}
