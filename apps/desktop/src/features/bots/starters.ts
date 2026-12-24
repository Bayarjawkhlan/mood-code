import type { Repeat, StarterTrigger, Trigger } from '@/lib/ipc'

export type StarterRepeat = Extract<StarterTrigger['when'], { type: 'schedule' }>['repeat']

// The limits of Rust's `starter.rs`. A trigger the owner wrote here can be larger than a shared one.
export const STARTERS_MAX = 20
const STARTER_PROMPT_MAX_CHARS = 8000

export const isTooLongToShare = (prompt: string) => [...prompt.trim()].length > STARTER_PROMPT_MAX_CHARS

const repeatOf = (repeat: Repeat): StarterRepeat | null => {
  switch (repeat.type) {
    case 'manual':
      return null
    case 'minutes':
    case 'weekly':
    case 'monthly':
    case 'hourly':
    case 'daily':
    case 'weekdays':
    case 'custom':
      return repeat
  }
}

// What a share keeps of a trigger: never its repositories, branch, project or access.
export const starterOf = (trigger: Pick<Trigger, 'name' | 'when' | 'prompt'>): StarterTrigger | null => {
  const { name, prompt, when } = trigger
  if (when.type === 'github') return { name, prompt, when: { type: 'github', event: when.event } }
  // Teams and channels are the owner's own, and a shared file has no field for them.
  if (when.type !== 'schedule') return null
  const repeat = repeatOf(when.repeat)
  return repeat && { name, prompt, when: { type: 'schedule', repeat } }
}

const hoursOf = (field: string): Array<number> | null => {
  const hours: Array<number> = []
  for (const part of field.split(',')) {
    const match = /^(\d+)(?:-(\d+)(?:\/(\d+))?)?$/.exec(part)
    if (!match) return null
    const from = Number(match[1])
    const to = match[2] === undefined ? from : Number(match[2])
    const step = match[3] === undefined ? 1 : Number(match[3])
    if (step === 0 || to > 23) return null
    for (let hour = from; hour <= to; hour += step) hours.push(hour)
  }
  return hours
}

// The cron patterns that read as a list of times on every day or on weekdays; null for any other.
export const cronTimes = (cron: string) => {
  const [minute = '', hour = '', day, month, weekday = '', ...rest] = cron.trim().split(/\s+/)
  if (rest.length > 0 || day !== '*' || month !== '*' || !/^\d+$/.test(minute)) return null
  if (weekday !== '*' && weekday !== '1-5') return null
  const hours = hoursOf(hour)
  if (!hours) return null
  return { weekdays: weekday === '1-5', minute: Number(minute), hours }
}

// `open` are the starters nobody turned on. What someone else asked for is not the owner's to pass on before they agree.
export const sharedTriggers = (triggers: ReadonlyArray<Trigger>, open: ReadonlyArray<StarterTrigger>) => {
  const own = triggers
    .filter((trigger) => trigger.proposal === null)
    .map(starterOf)
    .filter((trigger) => trigger !== null)
  return [...own, ...open.filter((trigger) => !own.some((mine) => mine.name === trigger.name))]
}
