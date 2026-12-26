import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { useProviders } from '@/features/models/store'
import { ANSWER_WAIT_MS } from '@/features/orchestration/constants'
import { onAutomationTool } from '@/features/orchestration/utils'
import { notifyNeedsInput, threadChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { AutomationProposalItem, Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { AutomationChange, AutomationToolName, ThreadToolReply } from '@/lib/ipc'
import { activeAutomationOf } from './active'
import { MAX_SCHEDULES } from './constants'
import { isInLoop } from './engine'
import { nextTimeOf } from './next-times'
import { untrusted } from './outside'
import { draftDetails, targetIdOf, withFields } from './proposals'
import { isSameScope } from './rule-scope'
import { findSchedule, runNow } from './runs'
import { useSchedules } from './store'
import { scheduleSentence } from './summary'
import type { Schedule, ScheduleDraft, ScheduleRun } from './types'
import {
  createSchedule,
  deleteSchedule,
  draftOf,
  newDraft,
  saveSchedule,
  setScheduleEnabled,
  usualWorkspace
} from './utils'

// The agent reads these replies, so they stay English whatever language the app shows.

const DEFAULT_RUNS = 5

const MAX_RUNS = 20

const ok = (text: string): ThreadToolReply => ({ text, isError: false })

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const threadsNow = () => useWorkspace.getState().threads

const timeText = (time: number) => new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })

const rootOf = (thread: Thread) => {
  let root = thread
  const seen = new Set([thread.id])
  while (root.parent) {
    const parentId = root.parent.threadId
    const parent = threadsNow().find((candidate) => candidate.id === parentId)
    if (!parent || seen.has(parent.id)) break
    seen.add(parent.id)
    root = parent
  }
  return root
}

const mustFind = (id: string) => {
  const schedule = findSchedule(id)
  if (!schedule) throw new Error(`There is no automation ${id}. automation_list shows them.`)
  return schedule
}

const agentName = (instanceId: string) =>
  useProviders.getState().instances.find((instance) => instance.id === instanceId)?.displayName ?? t`the agent`

export const sentenceOf = (draft: ScheduleDraft, id: string | null) =>
  scheduleSentence({ ...draft, id: id ?? '' }, agentName(draft.choice.instanceId), useSchedules.getState().schedules)

const RUN_WORDS: Record<ScheduleRun['status'], string> = {
  queued: 'waiting',
  running: 'running',
  done: 'succeeded',
  failed: 'failed',
  timedOut: 'timed out',
  stopped: 'stopped',
  skipped: 'skipped'
}

// Only an event brings words from outside; after another automation, the detail is that one's name.
const detailOf = ({ eventId, trigger }: ScheduleRun) =>
  trigger.detail === null || eventId === null
    ? trigger.detail
    : `started by\n${untrusted(trigger.url === null ? 'web call' : 'github', trigger.detail)}`

const runLine = (run: ScheduleRun) =>
  [`${timeText(run.startedAt)}: ${RUN_WORDS[run.status]}`, run.reason, detailOf(run)].filter(Boolean).join(' · ')

const whenLine = async (schedule: Schedule) => {
  const next = await nextTimeOf(schedule, Date.now())
  return next === null ? null : `next run ${timeText(next)}`
}

const list = async () => {
  const { schedules, isAllPaused } = useSchedules.getState()
  if (schedules.length === 0) return ok('There are no automations yet.')
  const lines = await Promise.all(
    schedules.map(async (schedule) => {
      const [last] = schedule.history
      const { instructions: _instructions, ...draft } = draftOf(schedule, '')
      const facts = [
        schedule.enabled ? 'on' : 'paused',
        await whenLine(schedule),
        last ? `last run ${runLine(last)}` : 'never ran'
      ].filter(Boolean)
      const settings = JSON.stringify({
        triggers: draft.triggers.map(({ when }) => when),
        folder: draft.folder,
        workspace: draft.workspace,
        access: draft.choice.access
      })
      return `${schedule.id} "${schedule.name}": ${facts.join(', ')}\n  ${settings}`
    })
  )
  return ok([isAllPaused ? 'All automations are paused right now.' : null, ...lines].filter(Boolean).join('\n'))
}

const history = (args: Record<string, unknown>) => {
  const schedule = mustFind(String(args.automationId))
  const wanted = typeof args.runs === 'number' ? Math.trunc(args.runs) : DEFAULT_RUNS
  const runs = schedule.history.slice(0, Math.min(MAX_RUNS, Math.max(1, wanted)))
  if (runs.length === 0) return ok(`"${schedule.name}" has not run yet.`)
  return ok(
    runs
      .map((run) => [`- ${runLine(run)}`, run.result && untrusted('last run', run.result)].filter(Boolean).join('\n'))
      .join('\n')
  )
}

// What an automation would be after the change; null for the changes that only name one.
const draftAfter = async (caller: Thread, change: AutomationChange) => {
  if (change.type === 'delete' || change.type === 'run') return null
  const { fields } = change
  if (change.type === 'create') {
    const project = useWorkspace.getState().projects.find((candidate) => candidate.id === caller.projectId)
    const usualFolder = fields.workspace === 'none' ? null : (project?.path ?? null)
    const base = newDraft({
      choice: { ...threadChoice(caller), access: 'supervised' },
      folder: usualFolder,
      workspace: await usualWorkspace(usualFolder)
    })
    return withFields(base, fields, await usualWorkspace(fields.folder ?? null), newId)
  }
  const schedule = mustFind(change.scheduleId)
  const { instructions } = await ipc.scheduleFiles(schedule.id)
  return withFields(draftOf(schedule, instructions), fields, await usualWorkspace(fields.folder ?? null), newId)
}

type Details = AutomationProposalItem['details']

const detailsOf = async (
  change: AutomationChange,
  draft: ScheduleDraft | null,
  target: Schedule | null
): Promise<Details> => {
  const { schedules } = useSchedules.getState()
  if (change.type === 'delete') return []
  if (change.type === 'run' || !draft)
    return target ? draftDetails(draftOf(target, ''), (field) => field === 'folder', schedules) : []
  const { fields } = change
  const details = draftDetails(draft, (field) => change.type === 'create' || fields[field] !== undefined, schedules)
  const losesRules = target !== null && !isSameScope(target, draft) && (await ipc.automationRules(target.id)).length > 0
  return [
    ...(fields.enabled === undefined ? [] : [{ label: t`State`, text: fields.enabled ? t`Active` : t`Paused` }]),
    ...details,
    ...(losesRules
      ? [
          {
            label: t`Always allowed`,
            text: t`Removed, because what you allowed was for the folder, agent and access it had before`
          }
        ]
      : [])
  ]
}

const checkDraft = (draft: ScheduleDraft, id: string | null) => {
  const { schedules } = useSchedules.getState()
  if (id === null && schedules.length >= MAX_SCHEDULES)
    throw new Error(`There are already ${MAX_SCHEDULES} automations, which is the limit.`)
  if (
    draft.triggers.some(({ when }) => when.type === 'after' && !schedules.some((other) => other.id === when.scheduleId))
  )
    throw new Error('An after trigger names an automation that does not exist. automation_list shows them.')
  if (id !== null && isInLoop(schedules, { id, triggers: draft.triggers }))
    throw new Error('These automations would start each other without end.')
}

const VERBS = { create: 'Created', update: 'Changed', delete: 'Deleted', run: 'Started' } as const

const changeItem = (threadId: string, id: string, patch: Partial<AutomationProposalItem>) =>
  useWorkspace.getState().changeThread(threadId, (thread) => ({
    ...thread,
    items: thread.items.map((item) =>
      item.kind === 'automationProposal' && item.id === id ? { ...item, ...patch } : item
    )
  }))

type Answer = { type: 'declined' } | { type: 'failed'; reason: string } | { type: 'done'; text: string }

const answerers = new Map<string, (answer: Answer) => void>()

const waitForAnswer = (id: string) =>
  new Promise<Answer | null>((resolve) => {
    const finish = (answer: Answer | null) => {
      clearTimeout(timer)
      answerers.delete(id)
      resolve(answer)
    }
    const timer = setTimeout(() => finish(null), ANSWER_WAIT_MS)
    answerers.set(id, finish)
  })

const propose = async (caller: Thread, tool: AutomationToolName, args: Record<string, unknown>) => {
  const own = activeAutomationOf(rootOf(caller))?.id ?? null
  const { id, change } = await ipc.automationPropose(tool, args, own)
  const targetId = targetIdOf(change)
  const target = targetId === null ? null : mustFind(targetId)
  const draft = await draftAfter(caller, change)
  if (draft) checkDraft(draft, targetId)
  const shown = draft ?? (target ? draftOf(target, '') : null)
  if (!shown) throw new Error('Nothing to change.')
  const item: AutomationProposalItem = {
    id,
    kind: 'automationProposal',
    action: change.type,
    name: target?.name ?? shown.name,
    sentence: sentenceOf(shown, targetId),
    details: await detailsOf(change, draft, target),
    status: 'asking',
    scheduleId: targetId
  }
  useWorkspace.getState().changeThread(caller.id, (thread) => ({ ...thread, items: [...thread.items, item] }))
  const { name } = item
  void notifyNeedsInput(caller.id, t`Asks about the automation “${name}”`)
  const answer = await waitForAnswer(id)
  if (answer === null)
    return ok('The user has not answered yet. The card stays in this thread, so do not ask again. End your turn.')
  switch (answer.type) {
    case 'done':
      return ok(answer.text)
    case 'declined':
      return { text: 'The user said no to this change. Go on without it, or ask what to change.', isError: true }
    case 'failed':
      return { text: `The user said yes, but it did not work: ${answer.reason}`, isError: true }
  }
}

// The automation can be edited while its card waits, and then the card no longer says what would happen.
const mustBeAsShown = async (change: AutomationChange, draft: ScheduleDraft | null, shown: Details) => {
  const targetId = targetIdOf(change)
  const now = await detailsOf(change, draft, targetId === null ? null : mustFind(targetId))
  if (JSON.stringify(now) !== JSON.stringify(shown))
    throw new Error('The automation changed while the card was open, so nothing was done.')
}

// The change comes from Rust, which kept what the card was made from; nothing the agent did since can alter it.
const apply = async (caller: Thread, change: AutomationChange, shown: Details) => {
  switch (change.type) {
    case 'run':
      await mustBeAsShown(change, null, shown)
      if (runNow(change.scheduleId) === null) throw new Error('Its last run is still going.')
      return change.scheduleId
    case 'delete':
      mustFind(change.scheduleId)
      await deleteSchedule(change.scheduleId)
      return null
    case 'create': {
      const draft = await draftAfter(caller, change)
      if (!draft) return null
      checkDraft(draft, null)
      await mustBeAsShown(change, draft, shown)
      return (await createSchedule(draft, change.fields.enabled ?? true)).id
    }
    case 'update': {
      const draft = await draftAfter(caller, change)
      if (!draft) return null
      checkDraft(draft, change.scheduleId)
      await mustBeAsShown(change, draft, shown)
      await saveSchedule(change.scheduleId, draft)
      const { enabled } = change.fields
      if (enabled !== undefined && enabled !== findSchedule(change.scheduleId)?.enabled)
        setScheduleEnabled(change.scheduleId, enabled)
      return change.scheduleId
    }
  }
}

const doneText = async (item: AutomationProposalItem, scheduleId: string | null) => {
  const schedule = scheduleId === null ? undefined : findSchedule(scheduleId)
  const next = schedule && item.action !== 'run' ? await whenLine(schedule) : null
  const hasWebCall = schedule?.triggers.some(({ when }) => when.type === 'webCall') === true && item.action === 'create'
  return [
    `${VERBS[item.action]} "${schedule?.name ?? item.name}"${scheduleId === null ? '' : ` (${scheduleId})`}${next ? `, ${next}` : ''}.`,
    hasWebCall ? 'Tell the user to open it in Automations: only they can make the token that web calls need.' : null
  ]
    .filter(Boolean)
    .join(' ')
}

const answering = new Set<string>()

export const findProposal = (thread: Thread, id: string) =>
  thread.items.find((item): item is AutomationProposalItem => item.kind === 'automationProposal' && item.id === id)

// Null when it went through, else why nothing was done.
export const applyProposalAnswer = async (threadId: string, id: string, isAllowed: boolean) => {
  const caller = threadsNow().find((thread) => thread.id === threadId)
  const item = caller && findProposal(caller, id)
  if (!caller || item?.status !== 'asking' || answering.has(id)) return t`This was answered already.`
  answering.add(id)
  try {
    const change = await ipc.automationProposalAnswer(id, isAllowed)
    if (!isAllowed || change === null) {
      changeItem(threadId, id, { status: 'declined' })
      answerers.get(id)?.({ type: 'declined' })
      return null
    }
    const scheduleId = await apply(caller, change, item.details)
    changeItem(threadId, id, { status: 'allowed', scheduleId })
    answerers.get(id)?.({ type: 'done', text: await doneText(item, scheduleId) })
    return null
  } catch (error) {
    const reason = errorText(error)
    changeItem(threadId, id, { status: 'expired' })
    answerers.get(id)?.({ type: 'failed', reason })
    return reason
  } finally {
    answering.delete(id)
  }
}

export const answerAutomationProposal = async (threadId: string, id: string, isAllowed: boolean) => {
  const problem = await applyProposalAnswer(threadId, id, isAllowed)
  if (problem !== null) toast.error(problem)
}

export const startAutomationTools = () =>
  onAutomationTool(async (caller, tool, args) => {
    try {
      switch (tool) {
        case 'automation_list':
          return await list()
        case 'automation_history':
          return history(args)
        case 'automation_create':
        case 'automation_update':
        case 'automation_run':
        case 'automation_delete':
          return await propose(caller, tool, args)
      }
    } catch (error) {
      return { text: errorText(error), isError: true }
    }
  })
