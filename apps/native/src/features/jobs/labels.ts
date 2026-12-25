import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { JobCard, JobColumn, JobGroup } from '@mood-code/protocol'

import type { RingState } from '@/components/status-ring'
import type { PlainAction } from '@/features/jobs/answers'
import type { Translate } from '@/locales/i18n'

export const COLUMN_LABELS: Record<JobColumn, MessageDescriptor> = {
  pending: msg({ message: 'Pending', context: 'jobs' }),
  waiting: msg({ message: 'Waiting', context: 'jobs' }),
  implementing: msg({ message: 'Implementing', context: 'jobs' }),
  done: msg({ message: 'Done', context: 'jobs' })
}

export function groupLabel(t: Translate, group: JobGroup, wave: number) {
  switch (group) {
    case 'needsYou':
      return t(msg`Needs you`)
    case 'wave':
      return t(msg`Wave ${wave}`)
    case 'planned':
      return t(msg`Planned`)
    case 'paused':
      return t(msg`Paused`)
    case 'toReview':
      return t(msg`To review`)
    case 'finished':
      return t(msg({ message: 'Finished', context: 'jobs' }))
  }
}

// `close` and `ship` are menus of their own.
export const ACTION_LABELS: Record<PlainAction, MessageDescriptor> = {
  answer: msg`Answer`,
  pickProject: msg`Pick a project`,
  start: msg`Start now`,
  queue: msg`Queue it…`,
  when: msg`When…`,
  unqueue: msg`Take off the queue`,
  goOnWithout: msg`Go on without it`,
  pause: msg`Pause`,
  stop: msg`Stop…`,
  handIn: msg`Ask it to hand in`,
  stopForReview: msg`Stop and review it…`,
  answerPlan: msg`Read the plan`,
  allowCheck: msg`Run the check…`,
  checkAgain: msg`Check again`,
  takeAsIs: msg`Take it as it is…`,
  askChanges: msg`Ask for changes…`,
  merge: msg`Merge…`,
  letAgentMerge: msg`Let the agent solve it…`,
  cancelMerge: msg`Do not merge`,
  finish: msg`Finish…`,
  throwAway: msg`Throw away its work…`,
  delete: msg`Delete job`
}

export function jobRing(card: JobCard): RingState {
  if (card.group === 'needsYou') return 'needsYou'
  if (card.open || card.column === 'implementing') return 'working'
  if (card.group === 'paused' || card.group === 'planned') return 'snoozed'
  if (card.group === 'toReview') return 'doneUnread'
  return card.group === 'finished' ? 'read' : 'idle'
}
