import type { JobActionKind, JobCard } from '@mood-code/protocol'

export type PlainAction = Exclude<JobActionKind, 'close' | 'ship'>

// The order the buttons of a job take when several are possible. Those not here stay in its menu.
const ON_SCREEN: readonly PlainAction[] = [
  'answer',
  'cancelMerge',
  'start',
  'merge',
  'letAgentMerge',
  'takeAsIs',
  'askChanges',
  'finish',
  'queue',
  'when',
  'unqueue',
  'goOnWithout',
  'handIn',
  'stopForReview',
  'checkAgain',
  'pause',
  'stop'
]
const MOST = 3

// The desktop's own suggestion first, then what else can be done. The plan and the check have buttons beside
// what has to be read before.
export function screenActions({ main, actions }: Pick<JobCard, 'main' | 'actions'>): PlainAction[] {
  const first = actions.filter(
    (action): action is PlainAction => action === main?.action && action !== 'close' && action !== 'ship'
  )
  const rest = ON_SCREEN.filter((action) => actions.includes(action) && action !== main?.action)
  return [...first, ...rest].filter((action) => action !== 'answerPlan' && action !== 'allowCheck').slice(0, MOST)
}
