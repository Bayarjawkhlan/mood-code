import { plural, t } from '@lingui/core/macro'
import { open, save } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { PLAIN_FORMAT, textOf } from '@/features/files/text'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { showPage } from '@/features/shell/utils'
import { automateSentence } from '@/features/threads/automate'
import { AUTOMATE_COMMAND } from '@/features/threads/constants'
import { questionsSummary } from '@/features/threads/questions'
import { withoutFileSnapshots } from '@/features/threads/snapshots'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { answerApproval, answerQuestion, deleteThread, newThreadChoice, submitPrompt } from '@/features/threads/utils'
import type { PluginAutomation } from '@/features/user-plugins/contributions'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Thread } from '@/features/workspace/types'
import { localProjects, paletteProjects } from '@/features/workspace/utils'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { AutomationWhen, AutomationWorkspace, ImportableTask, Repeat, ScheduleFiles } from '@/lib/ipc'
import {
  DEFAULT_CRON,
  DEFAULT_EVERY_MINUTES,
  DEFAULT_TIME,
  DRAFT_FILE,
  MAX_SCHEDULES,
  PREVIEW_COUNT,
  PREVIEW_REFRESH_MS,
  TRANSCRIPT_LIMIT
} from './constants'
import { isCompleted, isInLoop } from './engine'
import { isSameScope } from './rule-scope'
import {
  findSchedule,
  instructionsError,
  newThreadRecord,
  onRunSucceeded,
  requestBy,
  requestOfEvent,
  requestRun,
  startRuns
} from './runs'
import { useSchedules } from './store'
import type { ScheduleEditor } from './store'
import { exportText, parseExport } from './transfer'
import type {
  AutomationTrigger,
  DiffLine,
  DraftTrigger,
  FilledTemplate,
  RepeatKind,
  Schedule,
  ScheduleDraft,
  ScheduleSettings,
  ScheduleTemplate
} from './types'

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const findThread = (id: string | null) =>
  id === null ? undefined : useWorkspace.getState().threads.find((thread) => thread.id === id)

export const pickFolder = async () => {
  const selected = await open({
    directory: true,
    multiple: false,
    title: t`Folder the automation runs in`
  })
  return typeof selected === 'string' ? selected : null
}

// Repeat editing

const repeatTime = (repeat: Repeat) => {
  switch (repeat.type) {
    case 'daily':
    case 'weekdays':
    case 'weekly':
    case 'monthly':
      return { hour: repeat.hour, minute: repeat.minute }
    case 'hourly':
      return { ...DEFAULT_TIME, minute: repeat.minute }
    case 'minutes':
    case 'manual':
    case 'custom':
      return DEFAULT_TIME
  }
}

export const repeatOfKind = (kind: RepeatKind, previous: Repeat): Repeat => {
  const { hour, minute } = repeatTime(previous)
  switch (kind) {
    case 'manual':
      return { type: 'manual' }
    case 'minutes':
      return { type: 'minutes', every: DEFAULT_EVERY_MINUTES }
    case 'hourly':
      return { type: 'hourly', minute }
    case 'daily':
    case 'weekdays':
      return { type: kind, hour, minute }
    case 'weekly':
      return {
        type: 'weekly',
        weekdays: previous.type === 'weekly' ? previous.weekdays : [1],
        hour,
        minute
      }
    case 'monthly':
      return { type: 'monthly', day: previous.type === 'monthly' ? previous.day : 1, hour, minute }
    case 'custom':
      return {
        type: 'custom',
        cron: previous.type === 'custom' ? previous.cron : DEFAULT_CRON
      }
  }
}

export const withTime = (repeat: Repeat, value: string): Repeat => {
  const [hour, minute] = value.split(':').map(Number)
  if (hour === undefined || minute === undefined || Number.isNaN(hour) || Number.isNaN(minute)) return repeat
  switch (repeat.type) {
    case 'daily':
    case 'weekdays':
    case 'weekly':
    case 'monthly':
      return { ...repeat, hour, minute }
    default:
      return repeat
  }
}

export const timeValue = (hour: number, minute: number) =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

const two = (value: number) => String(value).padStart(2, '0')

export const toLocalInput = (time: number) => {
  const at = new Date(time)
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`
}

export const fromLocalInput = (value: string) => {
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

const defaultScheduleChoice = (): ModelChoice => ({
  ...newThreadChoice(),
  access: 'auto'
})

// Schedule CRUD

const settingsIn = (draft: ScheduleDraft): ScheduleSettings => {
  const { triggers: _triggers, instructions: _instructions, ...settings } = draft
  return settings
}

export const newDraft = (patch: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  name: '',
  description: '',
  folder: null,
  workspace: 'none',
  runsOn: null,
  choice: defaultScheduleChoice(),
  triggers: [],
  missed: { type: 'run' },
  overlap: 'skip',
  check: null,
  retries: 0,
  timeLimitMinutes: null,
  session: 'fresh',
  ifAsked: 'refuse',
  tell: 'problems',
  instructions: '',
  ...patch
})

export const draftOf = (schedule: Schedule, instructions: string): ScheduleDraft => ({
  name: schedule.name,
  description: schedule.description,
  folder: schedule.folder,
  workspace: schedule.workspace,
  runsOn: schedule.runsOn,
  choice: schedule.choice,
  triggers: schedule.triggers.map(({ id, when }) => ({ id, when })),
  missed: schedule.missed,
  overlap: schedule.overlap,
  check: schedule.check,
  retries: schedule.retries,
  timeLimitMinutes: schedule.timeLimitMinutes,
  session: schedule.session,
  ifAsked: schedule.ifAsked,
  tell: schedule.tell,
  instructions
})

export const newTrigger = (when: AutomationWhen): DraftTrigger => ({ id: newId(), when })

// A trigger that did not change keeps its place in time; a new or changed one counts from now.
const anchored = (
  triggers: ReadonlyArray<DraftTrigger>,
  before: ReadonlyArray<AutomationTrigger>,
  now: number
): Array<AutomationTrigger> =>
  triggers.map(({ id, when }) => {
    const known = before.find((trigger) => trigger.id === id && JSON.stringify(trigger.when) === JSON.stringify(when))
    return { id, when, anchorAt: known?.anchorAt ?? now }
  })

export const isCronShaped = (cron: string) => cron.trim().split(/\s+/).length === 5

export const cronShapeText = () => t`A cron pattern has 5 parts, such as 0 9 * * 1-5`

const cronsOf = (triggers: ReadonlyArray<DraftTrigger>) =>
  triggers.flatMap(({ when }) => (when.type === 'schedule' && when.repeat.type === 'custom' ? [when.repeat] : []))

// Only Rust knows every pattern the scheduler takes.
const cronErrorOf = async (repeats: ReadonlyArray<Repeat>) => {
  for (const repeat of repeats) {
    try {
      await ipc.schedulePreview(repeat, 1)
    } catch (error) {
      return errorText(error)
    }
  }
  return null
}

export const cronProblem = (triggers: ReadonlyArray<DraftTrigger>) => cronErrorOf(cronsOf(triggers))

export const useCronError = (triggers: ReadonlyArray<DraftTrigger>) => {
  const key = JSON.stringify(cronsOf(triggers))

  const [found, setFound] = useState<{ key: string; error: string | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    void cronErrorOf(JSON.parse(key) as Array<Repeat>).then((error) => {
      if (!cancelled) setFound({ key, error })
    })
    return () => {
      cancelled = true
    }
  }, [key])

  return found?.key === key ? found.error : null
}

// What keeps a draft from being saved; null when nothing does.
export const draftProblem = (draft: ScheduleDraft, scheduleId: string | null) => {
  const { schedules } = useSchedules.getState()
  if (draft.name.trim() === '') return t`Give it a name`
  if (draft.instructions.trim() === '') return t`Write what it should do`
  if (draft.triggers.some(({ when }) => when.type === 'github' && when.repos.length === 0))
    return t`Add a repository to the GitHub trigger`
  if (cronsOf(draft.triggers).some(({ cron }) => !isCronShaped(cron))) return cronShapeText()
  const isNew = (when: AutomationWhen, id: string) =>
    !schedules
      .find((schedule) => schedule.id === scheduleId)
      ?.triggers.some((trigger) => trigger.id === id && JSON.stringify(trigger.when) === JSON.stringify(when))
  if (draft.triggers.some(({ id, when }) => when.type === 'once' && when.at <= Date.now() && isNew(when, id)))
    return t`Pick a time that has not passed yet`
  if (draft.triggers.some(({ when }) => when.type === 'after' && !schedules.some(({ id }) => id === when.scheduleId)))
    return t`Pick the automation it runs after`
  if (scheduleId !== null && isInLoop(schedules, { id: scheduleId, triggers: draft.triggers }))
    return t`These automations would start each other without end`
  return null
}

const limitText = () => plural(MAX_SCHEDULES, { one: 'There can be # automation', other: 'There can be # automations' })

export const createSchedule = async (draft: ScheduleDraft, enabled = true, id: string = newId()) => {
  if (useSchedules.getState().schedules.length >= MAX_SCHEDULES) throw new Error(limitText())
  const now = Date.now()
  const schedule: Schedule = {
    ...settingsIn(draft),
    id,
    name: draft.name.trim(),
    triggers: anchored(draft.triggers, [], now),
    enabled,
    problem: null,
    suggestImprovements: false,
    improveThreadId: null,
    unread: false,
    createdAt: now,
    history: []
  }
  await ipc.scheduleDir(schedule.id)
  await ipc.scheduleWriteInstructions(schedule.id, draft.instructions)
  useSchedules.getState().add(schedule)
  return schedule
}

const writing = new Map<string, Promise<unknown>>()

// A save writes the instructions first and the rest after it, so a second one must not start in between.
const inTurn = async <T>(id: string, write: () => Promise<T>): Promise<T> => {
  const turn = (writing.get(id) ?? Promise.resolve()).then(write)
  const ended = turn.catch(() => undefined)
  writing.set(id, ended)
  try {
    return await turn
  } finally {
    if (writing.get(id) === ended) writing.delete(id)
  }
}

const isStill = async (id: string, read: ScheduleDraft) => {
  const { instructions } = await ipc.scheduleFiles(id)
  const schedule = findSchedule(id)
  return schedule !== undefined && JSON.stringify(draftOf(schedule, instructions)) === JSON.stringify(read)
}

// False when the automation is not what was `read` anymore, and then nothing is saved.
export const saveScheduleAsRead = (id: string, draft: ScheduleDraft, read: ScheduleDraft) =>
  inTurn(id, async () => {
    if (!(await isStill(id, read))) return false
    await writeSchedule(id, draft)
    return true
  })

export const saveSchedule = (id: string, draft: ScheduleDraft, enabled?: boolean) =>
  inTurn(id, () => writeSchedule(id, draft, enabled))

const writeSchedule = async (id: string, draft: ScheduleDraft, enabled?: boolean) => {
  const schedule = findSchedule(id)
  if (!schedule) return
  if (!isSameScope(schedule, draft)) await ipc.automationRulesClear(id)
  await ipc.scheduleWriteInstructions(id, draft.instructions)
  useSchedules.getState().update(id, {
    ...settingsIn(draft),
    name: draft.name.trim(),
    triggers: anchored(draft.triggers, schedule.triggers, Date.now()),
    problem: null,
    ...(enabled !== undefined && { enabled })
  })
  useSchedules.getState().bumpFiles(id)
}

// A Git project gets a worktree per run unless its owner chooses otherwise.
export const usualWorkspace = async (folder: string | null): Promise<AutomationWorkspace> => {
  if (folder === null) return 'none'
  try {
    const { current, defaultBranch } = await ipc.gitBranches(folder)
    return (current ?? defaultBranch) ? 'worktree' : 'checkout'
  } catch {
    // A run in a worktree that cannot be made fails with the reason; one in the folder itself would just go ahead.
    const status = await ipc.gitStatus(folder).catch(() => null)
    return status?.isRepo === false && status.problem === null ? 'checkout' : 'worktree'
  }
}

// The editor

export const openNewSchedule = (patch: Partial<ScheduleDraft> = {}) => {
  const draft = newDraft(patch)
  // Compared with an empty one, so leaving a filled-in template or sentence asks first.
  useSchedules.getState().openEditor({
    scheduleId: null,
    isNew: true,
    draft,
    saved: newDraft({ choice: draft.choice }),
    testRunId: null
  })
}

// `/automate` in a thread whose agent has no Mood Code tools opens the editor instead of asking the agent.
// With the tools, the agent makes the automation in a thread.
export const opensAutomation = (prompt: string, hasTools: boolean) => {
  const sentence = automateSentence(prompt)
  return sentence !== null && (sentence === '' || !hasTools)
}

export const takeAutomate = (prompt: string, hasTools: boolean, folder: string | null) => {
  const sentence = automateSentence(prompt)
  if (sentence === null) return false
  if (sentence === '') {
    const slashCommand = `/${AUTOMATE_COMMAND}`
    toast.error(t`Describe what to do and when after ${slashCommand}`)
    return true
  }
  if (hasTools) return false
  void usualWorkspace(folder).then((workspace) => {
    openNewSchedule({ instructions: sentence, folder, workspace })
    showPage('schedules')
  })
  return true
}

export const openScheduleEditor = async (id: string) => {
  const schedule = findSchedule(id)
  if (!schedule) return
  try {
    const { instructions } = await ipc.scheduleFiles(id)
    const draft = draftOf(schedule, instructions)
    useSchedules.getState().openEditor({ scheduleId: id, isNew: false, draft, saved: draft, testRunId: null })
  } catch (error) {
    toast.error(instructionsError(error))
  }
}

// A template that works in a project starts with the one used last; the editor shows it and it can be changed.
const lastProjectFolder = () => paletteProjects(localProjects(useWorkspace.getState().projects))[0]?.path ?? null

export const templateFields = (
  { triggers, workspace, settings, ...texts }: FilledTemplate,
  projectFolder = lastProjectFolder()
): Partial<ScheduleDraft> => {
  const folder = workspace === 'none' ? null : projectFolder
  return {
    ...texts,
    ...settings,
    triggers: triggers.map(newTrigger),
    folder,
    workspace: folder === null ? 'none' : workspace
  }
}

export const openTemplate = (template: FilledTemplate) => openNewSchedule(templateFields(template))

export const filledPluginTemplate = (
  { template, when }: Pick<PluginAutomation, 'template' | 'when'>,
  instructions: string
): FilledTemplate => ({
  name: template.title,
  description: template.description,
  instructions,
  triggers: [when],
  workspace: template.workspace
})

export const filledTemplate = (template: ScheduleTemplate): FilledTemplate => ({
  name: translate(template.name),
  description: translate(template.description),
  instructions: translate(template.instructions),
  triggers: template.triggers,
  workspace: template.workspace,
  settings: template.settings
})

// GitHub triggers that name no repository yet get the ones of the chosen project.
export const withRepos = (triggers: ReadonlyArray<DraftTrigger>, repos: ReadonlyArray<string>) =>
  triggers.map((trigger) =>
    trigger.when.type === 'github' && trigger.when.repos.length === 0
      ? { ...trigger, when: { ...trigger.when, repos: [...repos] } }
      : trigger
  )

export const fillRepos = (repos: ReadonlyArray<string>) => {
  const { editor, changeDraft } = useSchedules.getState()
  const isEmpty = ({ when }: DraftTrigger) => when.type === 'github' && when.repos.length === 0
  if (!editor || repos.length === 0 || !editor.draft.triggers.some(isEmpty)) return
  changeDraft({ triggers: withRepos(editor.draft.triggers, repos) })
}

// A test needs less than a save, so a trigger can still be half filled in.
export const canTestDraft = (draft: ScheduleDraft) => draft.name.trim() !== '' && draft.instructions.trim() !== ''

export const isEditorDirty = ({ draft, saved }: ScheduleEditor) => JSON.stringify(draft) !== JSON.stringify(saved)

export const saveEditor = async () => {
  const { editor } = useSchedules.getState()
  if (!editor) return
  const { scheduleId, draft, isNew } = editor
  try {
    const cronError = await cronProblem(draft.triggers)
    if (cronError !== null) throw new Error(cronError)
    const id = scheduleId ?? (await createSchedule(draft)).id
    if (scheduleId !== null) await saveSchedule(scheduleId, draft, isNew ? true : undefined)
    useSchedules.getState().openSchedule(id)
  } catch (error) {
    const detail = errorText(error)
    toast.error(t`Could not save the automation: ${detail}`)
  }
}

// `triggerId` names a GitHub trigger to test with its newest matching event.
const testRequest = async (scheduleId: string, draft: ScheduleDraft, triggerId: string | null) => {
  const when = draft.triggers.find((trigger) => trigger.id === triggerId)?.when
  if (triggerId === null || when?.type !== 'github') return { request: requestBy('test'), isSample: false }
  const event = await ipc.automationTestEvent(scheduleId, { ...when, id: triggerId, anchorAt: 0 })
  return { request: requestOfEvent(event, 'test'), isSample: event.sample }
}

// `onCreated` hears of a new one before its test starts, because the test can still fail.
export const testDraft = async (
  existingId: string | null,
  draft: ScheduleDraft,
  triggerId: string | null,
  onCreated: (scheduleId: string) => void = () => {}
) => {
  const scheduleId = existingId ?? (await createSchedule(draft, false)).id
  if (existingId === null) onCreated(scheduleId)
  const { request, isSample } = await testRequest(scheduleId, draft, triggerId)
  return { scheduleId, isSample, runId: requestRun(scheduleId, request, draft) }
}

export const testEditor = async (triggerId: string | null) => {
  const { editor } = useSchedules.getState()
  if (!editor) return
  const { draft } = editor
  try {
    const { runId, isSample } = await testDraft(editor.scheduleId, draft, triggerId, (scheduleId) => {
      useSchedules.getState().changeEditor({ scheduleId, saved: draft })
      toast.info(t`Saved it paused, so the test has a place in History`)
    })
    if (isSample) toast.info(t`No matching event was found, so the test uses sample values`)
    if (runId !== null) useSchedules.getState().changeEditor({ testRunId: runId })
  } catch (error) {
    const detail = errorText(error)
    toast.error(t`Could not start the test: ${detail}`)
  }
}

// Times and events that passed while it was off are not made up for.
export const applyScheduleEnabled = (id: string, enabled: boolean) => {
  const schedule = findSchedule(id)
  if (!schedule) return null
  if (!enabled) {
    useSchedules.getState().update(id, { enabled })
    return null
  }
  const now = Date.now()
  const triggers = schedule.triggers.map((trigger) => ({ ...trigger, anchorAt: now }))
  if (isCompleted(triggers)) return t`Its time has passed. Edit it to pick another.`
  useSchedules.getState().update(id, { enabled, triggers, problem: null })
  return null
}

export const setScheduleEnabled = (id: string, enabled: boolean) => {
  const problem = applyScheduleEnabled(id, enabled)
  if (problem !== null) toast.error(problem)
}

export const setAllPaused = (isAllPaused: boolean) => {
  const now = Date.now()
  const { schedules } = useSchedules.getState()
  useSchedules.setState({
    isAllPaused,
    ...(!isAllPaused && {
      schedules: schedules.map((schedule) => ({
        ...schedule,
        triggers: schedule.triggers.map((trigger) => ({ ...trigger, anchorAt: Math.max(trigger.anchorAt, now) }))
      }))
    })
  })
}

export const copySchedule = async (schedule: Schedule) => {
  const { instructions } = await ipc.scheduleFiles(schedule.id)
  const { name } = schedule
  const draft = draftOf(schedule, instructions)
  // Paused, so two of them never run side by side by accident.
  return createSchedule(
    { ...draft, name: t`${name} (copy)`, triggers: draft.triggers.map(({ when }) => newTrigger(when)) },
    false
  )
}

export const duplicateSchedule = async (id: string) => {
  const schedule = findSchedule(id)
  if (!schedule) return null
  try {
    return await copySchedule(schedule)
  } catch (error) {
    const detail = errorText(error)
    toast.error(t`Could not duplicate the automation: ${detail}`)
    return null
  }
}

// A run outlives its schedule only in the archive, as a plain thread.
const archiveRuns = (threads: Array<Thread>, isGone: (scheduleId: string) => boolean, now: number) =>
  threads.map((thread): Thread => {
    if (thread.schedule?.role !== 'run' || !isGone(thread.schedule.scheduleId)) return thread
    return { ...thread, schedule: undefined, archivedAt: thread.archivedAt ?? now, pinnedAt: null }
  })

export const deleteScheduleText = ({ name }: Pick<Schedule, 'name'>) =>
  t`“${name}”, its instructions and its history are removed. The threads of its past runs move to Settings → Archive. This cannot be undone.`

export const deleteSchedule = async (id: string) => {
  const schedule = findSchedule(id)
  if (!schedule) return
  if (schedule.improveThreadId) deleteThread(schedule.improveThreadId)
  const { threads } = useWorkspace.getState()
  useWorkspace.setState({ threads: archiveRuns(threads, (scheduleId) => scheduleId === id, Date.now()) })
  useSchedules.getState().remove(id)
  try {
    await ipc.scheduleRemove(id)
  } catch (error) {
    const detail = String(error)
    toast.error(t`Could not remove the automation folder: ${detail}`)
  }
}

export const importTasks = async (tasks: Array<ImportableTask>) => {
  const choice = defaultScheduleChoice()
  let imported = 0
  for (const task of tasks) {
    try {
      await createSchedule(
        newDraft({ name: task.name, description: task.description, choice, instructions: task.instructions }),
        false
      )
      imported++
    } catch (error) {
      const { name } = task
      const detail = String(error)
      toast.error(t`Could not import ${name}: ${detail}`)
    }
  }
  return imported
}

const EXPORT_FILTERS = [{ name: 'JSON', extensions: ['json'] }]

export const exportSchedules = async (schedules: ReadonlyArray<Schedule>) => {
  try {
    const path = await save({
      title: t`Export automations`,
      defaultPath: 'automations.json',
      filters: EXPORT_FILTERS
    })
    if (path === null) return
    const items = await Promise.all(
      schedules.map(async (schedule) => ({
        schedule,
        instructions: (await ipc.scheduleFiles(schedule.id)).instructions
      }))
    )
    await ipc.writeFile(path, exportText(items), PLAIN_FORMAT, { type: 'any' })
    toast.success(plural(items.length, { one: 'Exported # automation', other: 'Exported # automations' }))
  } catch (error) {
    const detail = errorText(error)
    toast.error(t`Could not export the automations: ${detail}`)
  }
}

export const importSchedules = async () => {
  try {
    const path = await open({ multiple: false, title: t`Import automations`, filters: EXPORT_FILTERS })
    if (typeof path !== 'string') return
    const known = new Set(useProviders.getState().instances.map((instance) => instance.id))
    const read = parseExport(textOf(await ipc.readFile(path)).text, defaultScheduleChoice(), known, newId)
    if (read === null || read.length === 0) {
      toast.error(t`That file has no automations in it`)
      return
    }
    for (const { id, draft } of read) {
      const isLoop = isInLoop(useSchedules.getState().schedules, { id, triggers: draft.triggers })
      const triggers = isLoop ? draft.triggers.filter(({ when }) => when.type !== 'after') : draft.triggers
      await createSchedule({ ...draft, triggers }, false, id)
    }
    toast.success(
      plural(read.length, { one: 'Imported # paused automation', other: 'Imported # paused automations' }),
      { description: t`Check the folder, access and check command of each before you resume it.` }
    )
  } catch (error) {
    const detail = errorText(error)
    toast.error(t`Could not import the automations: ${detail}`)
  }
}

// The improve turn is hidden, so nobody could answer it: a request is turned down at once.
const refuseImproveRequests = () => {
  for (const threadId of Object.keys(improvingThreads)) {
    for (const approval of useApprovals.getState().byThread[threadId] ?? [])
      void answerApproval(threadId, approval.requestId, 'deny')
    for (const question of useQuestions.getState().byThread[threadId] ?? [])
      void answerQuestion(threadId, question.requestId, null)
  }
}

export const startScheduler = (saveState: () => Promise<void>) => {
  onRunSucceeded((scheduleId, runId) => void improveFromRun(scheduleId, runId))
  const stops = [
    startRuns(saveState),
    useApprovals.subscribe(refuseImproveRequests),
    useQuestions.subscribe(refuseImproveRequests),
    useWorkspace.subscribe((state, previous) => {
      if (state.threads !== previous.threads && Object.keys(improvingThreads).length > 0)
        queueMicrotask(() => checkImproves(state.threads))
    })
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

// Improve from a run: a hidden one-off turn in the schedule folder writes a draft, which becomes the proposal

const ITEM_LABELS = { user: 'User', assistant: 'Assistant' } as const

const itemText = (item: ChatItem) => {
  switch (item.kind) {
    case 'user':
    case 'assistant':
      return `${ITEM_LABELS[item.kind]}:\n${item.text}`
    case 'tool':
      return `Tool ${item.name}: ${item.detail}${item.output ? `\n${item.output}` : ''}`
    case 'notice':
      return `Note: ${item.text}`
    case 'questions':
      return `Questions:\n${questionsSummary(item.questions, item.answers)}`
    case 'threadResult':
      return `Sub-thread result:\n${item.text}`
    case 'threadQuestion':
      return `Sub-thread question:\n${item.question}${item.answer ? `\nAnswer: ${item.answer.text}` : ''}`
    case 'thinking':
    case 'subThread':
    case 'memory':
    case 'handoff':
    case 'threadHandoff':
    case 'automationProposal':
      return ''
  }
}

const transcriptText = (items: Array<ChatItem>) => {
  const text = items.map(itemText).filter(Boolean).join('\n\n')
  return text.length > TRANSCRIPT_LIMIT ? text.slice(-TRANSCRIPT_LIMIT) : text
}

// The agent reads this, so it stays English whatever language the app shows.
const improvePrompt = (instructions: string, transcript: string) =>
  [
    'Improve the instructions of this schedule from one of its runs.',
    `The current INSTRUCTIONS.md:\n\n<instructions>\n${instructions}\n</instructions>`,
    `The run's transcript (its last ${TRANSCRIPT_LIMIT.toLocaleString('en')} characters):\n\n<transcript>\n${transcript}\n</transcript>`,
    `Write a proposed version of the instructions to ${DRAFT_FILE}: the complete text, not a diff. Leave INSTRUCTIONS.md unchanged, change no other file and do not run the instructions. Then say in one or two lines what you changed and why.`
  ].join('\n\n')

type Improving = { scheduleId: string; runId: string }

// The hidden improve threads with a turn going, by thread id. Not persisted: a restart ends the turn.
let improvingThreads: Record<string, Improving> = {}

const dropImproveThread = (scheduleId: string) => {
  const threadId = findSchedule(scheduleId)?.improveThreadId ?? null
  if (threadId === null) return
  useSchedules.getState().update(scheduleId, { improveThreadId: null })
  if (findThread(threadId)) deleteThread(threadId)
}

const improveFailed = (scheduleId: string, runId: string, message: string) => {
  toast.error(message, { action: { label: t`Retry`, onClick: () => void improveFromRun(scheduleId, runId) } })
}

const finishImprove = async (threadId: string, thread: Thread) => {
  const entry = improvingThreads[threadId]
  if (!entry) return
  const { [threadId]: _done, ...rest } = improvingThreads
  improvingThreads = rest
  const { scheduleId, runId } = entry
  useSchedules.getState().setImproving(scheduleId, null)
  const isDone = thread.lastTurnStatus === 'done'
  try {
    const kept = await ipc.scheduleFinishDraft(scheduleId, isDone)
    if (kept) {
      useSchedules.getState().bumpFiles(scheduleId)
      return
    }
  } catch (error) {
    const detail = String(error)
    dropImproveThread(scheduleId)
    improveFailed(scheduleId, runId, t`Could not keep the proposal: ${detail}`)
    return
  }
  dropImproveThread(scheduleId)
  improveFailed(
    scheduleId,
    runId,
    isDone ? t`The agent finished without proposing new instructions` : t`Could not improve the instructions`
  )
}

const checkImproves = (threads: Array<Thread>) => {
  for (const threadId of Object.keys(improvingThreads)) {
    const thread = threads.find((candidate) => candidate.id === threadId)
    if (!thread) {
      const entry = improvingThreads[threadId]
      const { [threadId]: _gone, ...rest } = improvingThreads
      improvingThreads = rest
      if (entry) useSchedules.getState().setImproving(entry.scheduleId, null)
      continue
    }
    if (thread.turnStartedAt === null && thread.lastTurnStatus !== null) void finishImprove(threadId, thread)
  }
}

export const improveFromRun = async (scheduleId: string, runId: string) => {
  const schedule = findSchedule(scheduleId)
  const run = schedule?.history.find((candidate) => candidate.id === runId)
  const thread = findThread(run?.threadId ?? null)
  if (!schedule || !thread) {
    toast.error(t`That run’s thread no longer exists`)
    return
  }
  if (useSchedules.getState().improving[scheduleId] !== undefined) return
  useSchedules.getState().setImproving(scheduleId, runId)
  let hiddenId: string | null = null
  try {
    const dir = await ipc.scheduleDir(scheduleId)
    await ipc.scheduleFinishDraft(scheduleId, false)
    const { instructions } = await ipc.scheduleFiles(scheduleId)
    dropImproveThread(scheduleId)
    const latest = findSchedule(scheduleId) ?? schedule
    const { name } = latest
    const hidden = newThreadRecord(
      { ...latest.choice, access: 'autoEdits' },
      t`Improve ${name}`,
      { scheduleId, role: 'improve' },
      { cwd: dir, runsOn: null, worktree: null }
    )
    hiddenId = hidden.id
    useWorkspace.getState().addThread(hidden)
    useSchedules.getState().update(scheduleId, { improveThreadId: hidden.id })
    improvingThreads = { ...improvingThreads, [hidden.id]: { scheduleId, runId } }
    const sent = submitPrompt(hidden.id, {
      text: improvePrompt(instructions.trim(), transcriptText(thread.items)),
      images: [],
      attachments: []
    })
    if (!sent) throw new Error(t`The agent did not take the prompt`)
  } catch (error) {
    if (hiddenId !== null) {
      const { [hiddenId]: _failed, ...rest } = improvingThreads
      improvingThreads = rest
    }
    useSchedules.getState().setImproving(scheduleId, null)
    dropImproveThread(scheduleId)
    const detail = String(error)
    improveFailed(scheduleId, runId, t`Could not ask for improvements: ${detail}`)
  }
}

// With `shown` it throws when either text is another one.
export const applyImprovement = async (scheduleId: string, apply: boolean, shown?: ScheduleFiles) => {
  await inTurn(scheduleId, () => ipc.scheduleResolveProposal(scheduleId, apply, shown))
  useSchedules.getState().bumpFiles(scheduleId)
  dropImproveThread(scheduleId)
}

export const resolveProposal = async (scheduleId: string, apply: boolean) => {
  try {
    await applyImprovement(scheduleId, apply)
  } catch (error) {
    const detail = String(error)
    toast.error(apply ? t`Could not apply the proposal: ${detail}` : t`Could not discard the proposal: ${detail}`)
  }
}

// Saved state from before the Schedules page: runs leave their projects and runs of deleted schedules are archived.
export const migrateScheduleThreads = () => {
  const { schedules } = useSchedules.getState()
  const known = new Set(schedules.map((schedule) => schedule.id))
  const improveIds = new Set(schedules.flatMap((schedule) => schedule.improveThreadId ?? []))
  const { threads, projects } = useWorkspace.getState()
  const projectPath = (id: string | null) => projects.find((project) => project.id === id)?.path
  const kept = threads.filter((thread) => thread.schedule?.role !== 'improve' || improveIds.has(thread.id))
  const migrated = archiveRuns(kept, (scheduleId) => !known.has(scheduleId), Date.now()).map((thread): Thread => {
    if (thread.schedule?.role !== 'run' || thread.projectId === null) return thread
    const path = thread.cwd ?? projectPath(thread.projectId)
    if (!path) return thread
    const items = thread.worktree && !thread.cwd ? withoutFileSnapshots(thread.items) : thread.items
    return { ...thread, projectId: null, cwd: path, items }
  })
  const changed = migrated.length !== threads.length || migrated.some((thread, index) => thread !== threads[index])
  if (changed) useWorkspace.setState({ threads: migrated })
}

// Opening a run thread from anywhere (Inbox, a notification, the menu bar icon) shows it in the Schedules page.
export const showRunOfThread = (threadId: string) => {
  const thread = findThread(threadId)
  if (thread?.schedule?.role !== 'run') return false
  const { scheduleId } = thread.schedule
  const run = findSchedule(scheduleId)?.history.find((candidate) => candidate.threadId === threadId)
  if (!run) return false
  useSchedules.getState().showRun(scheduleId, run.id)
  return true
}

// Longest common subsequence over lines; instruction files are small enough for the quadratic table.
export const lineDiff = (before: string, after: string): Array<DiffLine> => {
  const a = before.split('\n')
  const b = after.split('\n')
  const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lengths[i] as Array<number>
      const below = lengths[i + 1] as Array<number>
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const lines: Array<DiffLine> = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] ?? '' })
      i++
      j++
    } else if (j < b.length && (i === a.length || (lengths[i]?.[j + 1] ?? 0) >= (lengths[i + 1]?.[j] ?? 0))) {
      lines.push({ kind: 'added', text: b[j] ?? '' })
      j++
    } else {
      lines.push({ kind: 'removed', text: a[i] ?? '' })
      i++
    }
  }
  return lines
}

// Hooks

export const useScheduleFiles = (scheduleId: string) => {
  const version = useSchedules((state) => state.fileVersions[scheduleId] ?? 0)

  const [files, setFiles] = useState<ScheduleFiles | null>(null)

  useEffect(() => {
    let cancelled = false
    ipc
      .scheduleDir(scheduleId)
      .then(() => ipc.scheduleFiles(scheduleId))
      .then((next) => {
        if (!cancelled) setFiles(next)
      })
      .catch((error: unknown) => console.error('Could not read the schedule files', error))
    return () => {
      cancelled = true
    }
  }, [scheduleId, version])

  return files
}

export const useAgentName = (instanceId: string) =>
  useProviders((state) => state.instances.find((instance) => instance.id === instanceId)?.displayName) ?? t`the agent`

export type RepeatPreview = { times: Array<number>; error: string | null }

export const useRepeatPreview = (repeat: Repeat, count = PREVIEW_COUNT) => {
  const key = JSON.stringify(repeat)

  const [preview, setPreview] = useState<RepeatPreview>({
    times: [],
    error: null
  })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => setTick((current) => current + 1), PREVIEW_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false
    const parsed = JSON.parse(key) as Repeat
    ipc
      .schedulePreview(parsed, count)
      .then((times) => {
        if (!cancelled) setPreview({ times, error: null })
      })
      .catch((error: unknown) => {
        if (!cancelled) setPreview({ times: [], error: String(error) })
      })
    return () => {
      cancelled = true
    }
  }, [key, count, tick])

  return preview
}
