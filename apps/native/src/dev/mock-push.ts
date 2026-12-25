import type { Command, CommandResult, ProtocolError, PushEvent, PushTarget } from '@mood-code/protocol'

type Answer = { result: CommandResult } | { error: ProtocolError }

const TARGETS: Record<string, PushTarget> = {
  'demo-thread': { type: 'thread', threadId: 't-signing' },
  'demo-jobs': { type: 'jobs' }
}

let registered: PushEvent[] | null = null
let isAway = false

export function answerPush(
  command: Extract<Command, { type: 'registerPush' | 'unregisterPush' | 'getPush' | 'openPush' | 'setAppActive' }>,
  jobId: string | undefined
): Answer {
  switch (command.type) {
    case 'registerPush':
      registered = command.events
      console.info(`[demo desktop] push for ${command.events.join(', ') || 'nothing'}`)
      return { result: { type: 'registerPush', events: command.events } }
    case 'unregisterPush':
      registered = null
      console.info('[demo desktop] no push')
      return { result: { type: 'unregisterPush' } }
    case 'getPush':
      return { result: { type: 'getPush', registered: registered !== null, events: registered ?? [] } }
    case 'openPush': {
      const target: PushTarget | undefined =
        command.id === 'demo-job' && jobId !== undefined ? { type: 'job', jobId } : TARGETS[command.id]
      return target
        ? { result: { type: 'openPush', target } }
        : { error: { code: 'notFound', message: 'That notification is too old.', retryable: false } }
    }
    case 'setAppActive':
      if (isAway === command.active) console.info(`[demo desktop] the phone is ${command.active ? 'back' : 'away'}`)
      isAway = !command.active
      return { result: { type: 'setAppActive' } }
  }
}
