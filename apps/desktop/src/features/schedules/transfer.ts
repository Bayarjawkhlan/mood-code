import type { ModelChoice } from '@/features/models/types'
import { isRecord } from '@/lib/parse'
import { EXPORT_VERSION } from './constants'
import { parseSchedule } from './parse'
import type { DraftTrigger, Schedule, ScheduleDraft } from './types'

const FORMAT = 'mood-code-automations'

export type Exported = { schedule: Schedule; instructions: string }

// Always-allow rules, web call tokens and history stay on this Mac.
export const exportText = (items: ReadonlyArray<Exported>) => {
  const automations = items.map(({ schedule, instructions }) => {
    const {
      enabled: _enabled,
      problem: _problem,
      runsOn: _runsOn,
      improveThreadId: _improveThreadId,
      unread: _unread,
      createdAt: _createdAt,
      history: _history,
      triggers,
      ...settings
    } = schedule
    return { ...settings, triggers: triggers.map(({ id, when }) => ({ id, when })), instructions }
  })
  return `${JSON.stringify({ format: FORMAT, version: EXPORT_VERSION, automations }, null, 2)}\n`
}

export type Imported = { id: string; draft: ScheduleDraft }

// The file may come from someone else, so it never brings full access along.
const importedChoice = (choice: ModelChoice, fallback: ModelChoice, instanceIds: ReadonlySet<string>): ModelChoice => {
  const known = instanceIds.has(choice.instanceId) ? choice : fallback
  return { ...known, access: choice.access === 'full' ? 'auto' : choice.access }
}

// Null when it is not such a file. `newId` gives each automation and trigger its own id here.
export const parseExport = (
  text: string,
  fallback: ModelChoice,
  instanceIds: ReadonlySet<string>,
  newId: () => string
): Array<Imported> | null => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw) || raw.format !== FORMAT || !Array.isArray(raw.automations)) return null
  const read = raw.automations.flatMap((entry) => {
    const schedule = parseSchedule(entry, new Map(), '')
    if (!schedule || !isRecord(entry) || typeof entry.instructions !== 'string') return []
    return [{ schedule, instructions: entry.instructions }]
  })
  const ids = new Map(read.map(({ schedule }) => [schedule.id, newId()]))
  return read.map(({ schedule, instructions }) => {
    const triggers = schedule.triggers.flatMap(({ when }): Array<DraftTrigger> => {
      if (when.type !== 'after') return [{ id: newId(), when }]
      const scheduleId = ids.get(when.scheduleId)
      return scheduleId === undefined ? [] : [{ id: newId(), when: { ...when, scheduleId } }]
    })
    return {
      id: ids.get(schedule.id) ?? newId(),
      draft: {
        name: schedule.name,
        description: schedule.description,
        folder: schedule.folder,
        workspace: schedule.workspace,
        runsOn: null,
        choice: importedChoice(schedule.choice, fallback, instanceIds),
        triggers,
        missed: schedule.missed,
        overlap: schedule.overlap,
        check: schedule.check,
        retries: schedule.retries,
        timeLimitMinutes: schedule.timeLimitMinutes,
        session: schedule.session,
        ifAsked: schedule.ifAsked,
        tell: schedule.tell,
        instructions
      }
    }
  })
}
