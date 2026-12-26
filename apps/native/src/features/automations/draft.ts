import {
  type AutomationDraft,
  type AutomationRepeat,
  type AutomationTrigger,
  type AutomationWhen,
  MAX_AUTOMATION_TRIGGERS
} from '@mood-code/protocol'

// The whole draft stays in the form, so what the phone has no field for goes back as it came.
export type AutomationForm = {
  draft: Omit<AutomationDraft, 'triggers'>
  // `key` names the row on the phone. A new trigger has no id until the desktop gives it one.
  triggers: { key: string; trigger: AutomationTrigger }[]
}

let keys = 0
const newKey = () => `trigger-${++keys}`

export function formOf({ triggers, ...draft }: AutomationDraft): AutomationForm {
  return { draft, triggers: triggers.map((trigger) => ({ key: trigger.id ?? newKey(), trigger })) }
}

const NAME_CHARS = 48

// What the first line of the instructions says, for a name nobody typed.
export function suggestedName(instructions: string) {
  const line = instructions
    .split('\n')
    .map((text) => text.replace(/^[\s#>*-]+/, '').trim())
    .find((text) => text !== '')
  if (line === undefined) return ''
  const sentence = line.split(/[.!?:](?:\s|$)/)[0] ?? line
  if (sentence.length <= NAME_CHARS) return sentence
  const cut = sentence.slice(0, NAME_CHARS + 1)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 20)).trimEnd()
}

export function draftOf({ draft, triggers }: AutomationForm): AutomationDraft {
  const name = draft.name.trim()
  return {
    ...draft,
    name: name === '' ? suggestedName(draft.instructions) : name,
    triggers: triggers.map(({ trigger }) => trigger)
  }
}

const DEFAULT_CLOCK = { hour: 9, minute: 0 }
const HOUR = 60 * 60_000

export type TriggerKind = AutomationWhen['type']

function newWhen(kind: TriggerKind, now: number, repos: readonly string[], scheduleId: string): AutomationWhen {
  switch (kind) {
    case 'schedule':
      return { type: 'schedule', repeat: { type: 'weekdays', ...DEFAULT_CLOCK } }
    case 'once':
      return { type: 'once', at: Math.ceil((now + 1) / HOUR) * HOUR }
    case 'github':
      return { type: 'github', event: 'issueOpened', repos: repos.slice(0, 1), filters: [] }
    case 'webCall':
      return { type: 'webCall' }
    case 'after':
      return { type: 'after', scheduleId, outcome: 'finished' }
  }
}

type TriggerFacts = { now: number; repos: readonly string[]; scheduleId: string }

export function addTrigger(form: AutomationForm, kind: TriggerKind, { now, repos, scheduleId }: TriggerFacts) {
  if (!canAddTrigger(form, kind)) return form
  const trigger = { when: newWhen(kind, now, repos, scheduleId) }
  return { ...form, triggers: [...form.triggers, { key: newKey(), trigger }] }
}

// An automation has one address at most.
export function canAddTrigger({ triggers }: AutomationForm, kind: TriggerKind) {
  if (triggers.length >= MAX_AUTOMATION_TRIGGERS) return false
  return kind !== 'webCall' || triggers.every(({ trigger }) => trigger.when.type !== 'webCall')
}

export function setWhen(form: AutomationForm, key: string, when: AutomationWhen): AutomationForm {
  return {
    ...form,
    triggers: form.triggers.map((row) => (row.key === key ? { key, trigger: { ...row.trigger, when } } : row))
  }
}

export function dropTrigger(form: AutomationForm, key: string): AutomationForm {
  return { ...form, triggers: form.triggers.filter((row) => row.key !== key) }
}

export type RepeatKind = AutomationRepeat['type']

function clockOf(repeat: AutomationRepeat) {
  switch (repeat.type) {
    case 'daily':
    case 'weekdays':
    case 'weekly':
    case 'monthly':
      return { hour: repeat.hour, minute: repeat.minute }
    case 'hourly':
      return { ...DEFAULT_CLOCK, minute: repeat.minute }
    case 'minutes':
    case 'custom':
      return DEFAULT_CLOCK
  }
}

// The time that was picked stays, whichever way it repeats.
export function repeatAs(kind: RepeatKind, before: AutomationRepeat): AutomationRepeat {
  if (kind === before.type) return before
  const clock = clockOf(before)
  switch (kind) {
    case 'minutes':
      return { type: 'minutes', every: 15 }
    case 'hourly':
      return { type: 'hourly', minute: clock.minute }
    case 'daily':
    case 'weekdays':
      return { type: kind, ...clock }
    case 'weekly':
      return { type: 'weekly', weekdays: [1], ...clock }
    case 'monthly':
      return { type: 'monthly', day: 1, ...clock }
    case 'custom':
      return { type: 'custom', cron: '0 9 * * 1-5' }
  }
}

// A week needs a day, so the last one stays.
export function toggleWeekday(weekdays: readonly number[], day: number) {
  const next = weekdays.includes(day) ? weekdays.filter((one) => one !== day) : [...weekdays, day]
  return next.length === 0 ? [...weekdays] : next.sort((a, b) => a - b)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return false
  const keysOf = (value: Record<string, unknown>) => Object.keys(value).filter((key) => value[key] !== undefined)
  const own = keysOf(a)
  return own.length === keysOf(b).length && own.every((key) => isEqual(a[key], b[key]))
}

// The automation changed on the desktop while it was edited here: what was changed here stays, the rest is taken over.
export function rebase(base: AutomationDraft, mine: AutomationDraft, theirs: AutomationDraft): AutomationDraft {
  const next: Record<string, unknown> = { ...theirs }
  const [before, after] = [base as Record<string, unknown>, mine as Record<string, unknown>]
  for (const key of Object.keys(after)) if (!isEqual(before[key], after[key])) next[key] = after[key]
  // A place without a folder and a workspace belong together, so one side decides both.
  if (!isEqual(base.place, mine.place)) next.workspace = mine.workspace
  return next as AutomationDraft
}
