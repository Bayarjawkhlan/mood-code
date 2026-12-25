import type { PushEvent, PushTarget } from '@mood-code/protocol'

export type PushFacts = {
  wanted: boolean
  granted: boolean
  token: string | null
  // The token this desktop was given last.
  given: string | null
  registered: boolean
  registeredEvents: readonly PushEvent[]
  events: readonly PushEvent[]
}

export type PushStep = 'none' | 'register' | 'unregister'

function sameEvents(a: readonly PushEvent[], b: readonly PushEvent[]) {
  return a.length === b.length && a.every((event) => b.includes(event))
}

export function pushStep(facts: PushFacts): PushStep {
  const { wanted, granted, token, given, registered, registeredEvents, events } = facts
  if (!wanted || !granted) return registered ? 'unregister' : 'none'
  if (token === null) return 'none'
  return registered && given === token && sameEvents(registeredEvents, events) ? 'none' : 'register'
}

const PUSH_ID = /^[\w-]{1,128}$/

// Anyone who has the push token can send any data, so only something shaped like an id goes on.
export function pushIdOf(data: unknown): string | null {
  if (typeof data !== 'object' || data === null || !('id' in data)) return null
  return typeof data.id === 'string' && PUSH_ID.test(data.id) ? data.id : null
}

export type PushPlace = PushTarget | { type: 'list' }

export function placeOf(target: PushTarget | null): PushPlace {
  switch (target?.type) {
    case 'thread':
    case 'job':
    case 'jobs':
      return target
    default:
      return { type: 'list' }
  }
}
