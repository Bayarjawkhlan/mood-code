import type { SuggestionAnswer } from '@/lib/ipc'
import { REST_MS, SLOW_MS } from './constants'
import type { BarState, Health } from './types'

export type AskedBy = 'pause' | 'person'

export type Moment = {
  isOn: boolean
  isAutomatic: boolean
  isProjectOff: boolean
  isSetUp: boolean
  isReadOnly: boolean
  isComposing: boolean
  isInSnippet: boolean
  hasOneCursor: boolean
  health: Pick<Health, 'isStopped' | 'restsUntil'>
  now: number
}

export type WhyNot = 'everywhere' | 'project' | 'notSetUp' | 'notHere' | 'notByItself'

export const whyNot = (by: AskedBy, moment: Moment): WhyNot | null => {
  if (!moment.isOn) return 'everywhere'
  if (moment.isProjectOff) return 'project'
  if (!moment.isSetUp) return 'notSetUp'
  if (moment.isReadOnly || moment.isComposing || moment.isInSnippet || !moment.hasOneCursor) return 'notHere'
  if (by === 'person') return null
  const { isStopped, restsUntil } = moment.health
  return !moment.isAutomatic || isStopped || moment.now < restsUntil ? 'notByItself' : null
}

export const FRESH: Health = { outcome: null, lastMs: null, isStopped: false, restsUntil: 0 }

export const afterAnswer = (health: Health, answer: SuggestionAnswer, path: string, now: number): Health => {
  switch (answer.type) {
    case 'text':
    case 'nothing':
      return { ...FRESH, outcome: { type: 'answered', ms: answer.ms }, lastMs: answer.ms }
    case 'heldBack':
      // Nothing was asked, so what stopped the last request still holds.
      return health.isStopped ? health : { ...health, outcome: { type: 'heldBack', why: answer.why, path } }
    case 'cancelled':
      return health
    case 'failed': {
      const { failure } = answer
      return {
        outcome: { type: 'failed', failure },
        lastMs: health.lastMs,
        // A key the system did not hand out is not asked for again by itself, or its question comes back all the time.
        isStopped: failure.type === 'noKey' || failure.type === 'keyRefused' || failure.type === 'keyUnreadable',
        restsUntil: failure.type === 'tooMany' ? now + REST_MS : 0
      }
    }
  }
}

export const afterGivingUp = (health: Health, ms: number): Health =>
  health.isStopped || ms <= SLOW_MS ? health : { ...health, outcome: { type: 'tooLate', ms } }

export const barStateOf = (health: Health, isOff: boolean): BarState => {
  if (isOff) return 'off'
  switch (health.outcome?.type) {
    case 'failed':
      return 'failed'
    case 'tooLate':
      return 'slow'
    case 'answered':
      return health.outcome.ms > SLOW_MS ? 'slow' : 'on'
    default:
      return 'on'
  }
}
