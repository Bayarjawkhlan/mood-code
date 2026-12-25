import type { AutomationDraft, CommandOf, Outcome } from '@mood-code/protocol'
import { useBots } from '@/features/bots/store'
import { nextRunsOf } from '@/features/bots/utils'
import { scheduleTriggers } from '@/features/bots/views'
import { useEnvironments } from '@/features/environments/store'
import { useProviders } from '@/features/models/store'
import { pickerModels } from '@/features/models/utils'
import { isCompleted } from '@/features/schedules/engine'
import { timeZoneName } from '@/features/schedules/labels'
import { nextTimesOf } from '@/features/schedules/next-times'
import { isSameScope } from '@/features/schedules/rule-scope'
import { instructionsError, isEnvironmentMissing, isRunGoing } from '@/features/schedules/runs'
import { useSchedules } from '@/features/schedules/store'
import { SCHEDULE_TEMPLATES } from '@/features/schedules/templates'
import { applyProposalAnswer, findProposal, sentenceOf } from '@/features/schedules/tools'
import type { FilledTemplate, Schedule, ScheduleDraft } from '@/features/schedules/types'
import {
  applyImprovement,
  canTestDraft,
  copySchedule,
  createSchedule,
  cronProblem,
  deleteSchedule,
  deleteScheduleText,
  draftOf,
  draftProblem,
  filledPluginTemplate,
  filledTemplate,
  newDraft,
  saveScheduleAsRead,
  setAllPaused,
  templateFields,
  testDraft,
  usualWorkspace,
  withRepos
} from '@/features/schedules/utils'
import { automationTemplates } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { newId, useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { readAutomationDraft } from './automation-input'
import {
  automationProposalFingerprint,
  draftVersion,
  improvementFingerprint,
  pluginTemplateId,
  toAutomationDetail,
  toDraftView,
  toImprovement,
  toProposalView,
  toTemplateViews
} from './automation-views'
import { toTriggerView } from './bot-views'
import { loadCatalogs } from './choice'
import { errorText, failure, localThread, noProject, noThread, ok, projectOf } from './lookup'
import { findSchedule, noSchedule, scheduleViewOf } from './schedules'
import { useRemote } from './store'

type AutomationCommand = CommandOf<
  | 'getAutomation'
  | 'listAutomationTemplates'
  | 'newAutomationDraft'
  | 'reviewAutomation'
  | 'createAutomation'
  | 'saveAutomation'
  | 'testAutomation'
  | 'duplicateAutomation'
  | 'deleteAutomation'
  | 'setAutomationSuggests'
  | 'answerAutomationImprovement'
  | 'setSchedulesPaused'
  | 'getAutomationProposal'
  | 'answerAutomationProposal'
  | 'listBotTriggers'
>

const projectsNow = () => useWorkspace.getState().projects

const pluginTemplates = () => automationTemplates(useUserPlugins.getState().plugins)

const filesOf = async (scheduleId: string) => {
  try {
    await ipc.scheduleDir(scheduleId)
    return await ipc.scheduleFiles(scheduleId)
  } catch (error) {
    throw new Error(instructionsError(error), { cause: error })
  }
}

const reposOf = (folder: string | null) =>
  folder === null ? Promise.resolve([]) : ipc.prRepos(folder).catch((): Array<string> => [])

const detailOf = async (schedule: Schedule): Promise<Outcome> => {
  const { id } = schedule
  const files = await filesOf(id)
  const draft = draftOf(schedule, files.instructions)
  const [view, version, nextTimes, rules, status, improvement] = await Promise.all([
    scheduleViewOf(schedule),
    draftVersion(draft),
    schedule.enabled ? nextTimesOf(schedule.triggers) : Promise.resolve([]),
    ipc.automationRules(id),
    ipc.automationStatus(),
    toImprovement(files)
  ])
  return ok({
    type: 'getAutomation',
    automation: toAutomationDetail(schedule, draft, {
      schedule: view,
      version,
      sentence: sentenceOf(draft, id),
      nextTimes,
      completed: isCompleted(schedule.triggers),
      allowedRules: rules.length,
      ...(isEnvironmentMissing(schedule, useEnvironments.getState().environments) && { environmentGone: true }),
      improvement,
      deleteText: deleteScheduleText(schedule),
      projects: projectsNow(),
      tokens: status.tokens
    })
  })
}

const listTemplates = (): Outcome =>
  ok({
    type: 'listAutomationTemplates',
    templates: toTemplateViews(SCHEDULE_TEMPLATES, pluginTemplates()),
    environments: [
      { environmentId: null, name: useRemote.getState().status?.machineName ?? '', connected: true, canRun: true },
      ...useEnvironments.getState().environments.map((environment) => ({
        environmentId: environment.id,
        name: environment.name,
        connected: environment.status.state === 'connected',
        canRun: environment.via === 'ssh'
      }))
    ],
    timeZone: timeZoneName()
  })

const templateOf = async (templateId: string): Promise<FilledTemplate | null> => {
  const builtIn = SCHEDULE_TEMPLATES.find((template) => template.id === templateId)
  if (builtIn) return filledTemplate(builtIn)
  const item = pluginTemplates().find((candidate) => pluginTemplateId(candidate) === templateId)
  return item ? filledPluginTemplate(item, await ipc.userPluginAutomation(item.pluginId, item.template.id)) : null
}

const noTemplate = () => failure('notFound', 'That template is no longer there.')

const startDraft = async ({ templateId, projectId }: CommandOf<'newAutomationDraft'>): Promise<Outcome> => {
  const project = projectId === undefined ? undefined : projectOf(projectId)
  if (projectId !== undefined && !project) return noProject(projectId)
  const template = templateId === undefined ? undefined : await templateOf(templateId)
  if (template === null) return noTemplate()
  const folder = project?.path ?? null
  const filled = template
    ? templateFields(template, project?.path)
    : { folder, workspace: await usualWorkspace(folder) }
  const draft = newDraft(filled)
  const triggers = withRepos(draft.triggers, await reposOf(draft.folder))
  return ok({
    type: 'newAutomationDraft',
    draft: toDraftView({ ...draft, triggers }, projectsNow()),
    check: draft.check?.command ?? null
  })
}

const readDraft = async (input: AutomationDraft, base: ScheduleDraft) => {
  await loadCatalogs([input.choice.providerId])
  const { instances, catalogs } = useProviders.getState()
  return readAutomationDraft(input, {
    base,
    projects: projectsNow(),
    environments: useEnvironments.getState().environments,
    offered: {
      instances: instances.filter((instance) => instance.enabled),
      modelsOf: (instance) => pickerModels(instance, catalogs[instance.id]),
      catalogOf: (instance) => catalogs[instance.id],
      noAccount: 'That account is not available on this computer.'
    },
    now: Date.now(),
    newId
  })
}

const storedDraft = async (schedule: Schedule) => draftOf(schedule, (await filesOf(schedule.id)).instructions)

// A template's check command is the only one a phone can add, and it was shown whole.
const baseFrom = (templateId: string | undefined) => {
  if (templateId === undefined) return newDraft()
  const builtIn = SCHEDULE_TEMPLATES.find((template) => template.id === templateId)
  const isKnown = builtIn !== undefined || pluginTemplates().some((item) => pluginTemplateId(item) === templateId)
  return isKnown ? newDraft({ check: builtIn?.settings?.check ?? null }) : null
}

const saveProblem = async (draft: ScheduleDraft, scheduleId: string | null) =>
  draftProblem(draft, scheduleId) ?? (await cronProblem(draft.triggers))

const review = async ({ scheduleId, draft: input }: CommandOf<'reviewAutomation'>): Promise<Outcome> => {
  const schedule = scheduleId === undefined ? undefined : findSchedule(scheduleId)
  if (scheduleId !== undefined && !schedule) return noSchedule(scheduleId)
  const read = await readDraft(input, schedule ? await storedDraft(schedule) : newDraft())
  if (!read.ok) {
    return ok({
      type: 'reviewAutomation',
      review: { problem: read.message, sentence: '', nextTimes: [], losesRules: 0, repos: [] }
    })
  }
  const { draft } = read
  const [problem, nextTimes, repos, rules] = await Promise.all([
    saveProblem(draft, schedule?.id ?? null),
    nextTimesOf(draft.triggers),
    reposOf(draft.folder),
    schedule && !isSameScope(schedule, draft) ? ipc.automationRules(schedule.id) : Promise.resolve([])
  ])
  return ok({
    type: 'reviewAutomation',
    review: {
      problem,
      sentence: sentenceOf(draft, schedule?.id ?? null),
      nextTimes,
      losesRules: rules.length,
      repos
    }
  })
}

const create = async ({ draft: input, templateId, paused }: CommandOf<'createAutomation'>): Promise<Outcome> => {
  const base = baseFrom(templateId)
  if (!base) return noTemplate()
  const read = await readDraft(input, base)
  if (!read.ok) return failure('badRequest', read.message)
  const problem = await saveProblem(read.draft, null)
  if (problem !== null) return failure('badRequest', problem)
  const { id } = await createSchedule(read.draft, paused !== true)
  return ok({ type: 'createAutomation', scheduleId: id })
}

const changedMeanwhile = () => failure('invalidState', 'It was changed in the meantime. Open it again.')

const save = async ({ version, draft: input }: CommandOf<'saveAutomation'>, schedule: Schedule): Promise<Outcome> => {
  const base = await storedDraft(schedule)
  if ((await draftVersion(base)) !== version) {
    return changedMeanwhile()
  }
  const read = await readDraft(input, base)
  if (!read.ok) return failure('badRequest', read.message)
  const problem = await saveProblem(read.draft, schedule.id)
  if (problem !== null) return failure('badRequest', problem)
  if (!findSchedule(schedule.id)) return noSchedule(schedule.id)
  // Another save can have gone through since the version was compared.
  return (await saveScheduleAsRead(schedule.id, read.draft, base)) ? ok({ type: 'saveAutomation' }) : changedMeanwhile()
}

const test = async (command: CommandOf<'testAutomation'>): Promise<Outcome> => {
  const { scheduleId, templateId, triggerId } = command
  const schedule = scheduleId === undefined ? undefined : findSchedule(scheduleId)
  if (scheduleId !== undefined && !schedule) return noSchedule(scheduleId)
  const base = schedule ? await storedDraft(schedule) : baseFrom(templateId)
  if (!base) return noTemplate()
  const read = await readDraft(command.draft, base)
  if (!read.ok) return failure('badRequest', read.message)
  const { draft } = read
  if (!canTestDraft(draft)) return failure('badRequest', 'A test needs a name and instructions.')
  if (triggerId !== undefined) {
    const when = draft.triggers.find((trigger) => trigger.id === triggerId)?.when
    if (when?.type !== 'github' || when.repos.length === 0) {
      return failure('badRequest', 'Only a GitHub trigger with a repository can be tested with an event.')
    }
  }
  const isGoing = () => {
    const current = schedule && findSchedule(schedule.id)
    return current !== undefined && isRunGoing(current) && draft.overlap !== 'parallel'
  }
  if (isGoing()) return failure('invalidState', 'The previous run is still going.')
  let savedId: string | null = null
  try {
    const started = await testDraft(schedule?.id ?? null, draft, triggerId ?? null, (id) => {
      savedId = id
    })
    if (started.runId === null) return failure('invalidState', 'The previous run is still going.')
    return ok({
      type: 'testAutomation',
      scheduleId: started.scheduleId,
      runId: started.runId,
      sample: started.isSample
    })
  } catch (error) {
    const detail = errorText(error)
    if (savedId === null) return failure('internal', detail)
    return failure('internal', `It was saved, paused, but the test could not start: ${detail}`)
  }
}

const answerImprovement = async (
  { apply, fingerprint }: CommandOf<'answerAutomationImprovement'>,
  schedule: Schedule
): Promise<Outcome> => {
  const files = await filesOf(schedule.id)
  if (files.proposed === null) return failure('invalidState', 'There are no new instructions to answer.')
  if ((await improvementFingerprint(files)) !== fingerprint) {
    return failure('invalidState', 'The instructions changed in the meantime. Read them again.')
  }
  try {
    await applyImprovement(schedule.id, apply, files)
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
  return ok({ type: 'answerAutomationImprovement' })
}

const proposalIn = (threadId: string, proposalId: string) => {
  const thread = localThread(threadId)
  return thread && findProposal(thread, proposalId)
}

const answerProposal = async (command: CommandOf<'answerAutomationProposal'>): Promise<Outcome> => {
  const { threadId, proposalId, approve, fingerprint } = command
  const item = proposalIn(threadId, proposalId)
  if (!item) return failure('notFound', 'That request is no longer there.')
  if (item.status !== 'asking') return failure('invalidState', 'This was answered already.')
  if (approve && (await automationProposalFingerprint(item)) !== fingerprint) {
    return failure('invalidState', 'The request is not the one that was shown. Read it again.')
  }
  const problem = await applyProposalAnswer(threadId, proposalId, approve)
  if (problem !== null) return failure('invalidState', problem)
  const scheduleId = approve ? (proposalIn(threadId, proposalId)?.scheduleId ?? null) : null
  return ok({ type: 'answerAutomationProposal', scheduleId })
}

const botTriggers = async (): Promise<Outcome> => {
  const { bots, runs } = useBots.getState()
  const rows = scheduleTriggers(bots)
  const owners = new Map(rows.map(({ bot }) => [bot.id, bot]))
  const next = new Map(
    await Promise.all([...owners].map(async ([botId, bot]) => [botId, await nextRunsOf(bot)] as const))
  )
  return ok({
    type: 'listBotTriggers',
    triggers: rows.map(({ bot, trigger }) => ({
      botId: bot.id,
      botName: bot.name,
      trigger: {
        ...toTriggerView(bot, trigger, runs[trigger.id]?.[0]),
        nextRunAt: next.get(bot.id)?.[trigger.id] ?? null
      }
    }))
  })
}

const withSchedule = (scheduleId: string, act: (schedule: Schedule) => Promise<Outcome>) => {
  const schedule = findSchedule(scheduleId)
  return schedule ? act(schedule) : Promise.resolve(noSchedule(scheduleId))
}

export const handleAutomationCommand = async (command: AutomationCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'getAutomation':
      return withSchedule(command.scheduleId, detailOf)
    case 'listAutomationTemplates':
      return listTemplates()
    case 'newAutomationDraft':
      return startDraft(command)
    case 'reviewAutomation':
      return review(command)
    case 'createAutomation':
      return create(command)
    case 'saveAutomation':
      return withSchedule(command.scheduleId, (schedule) => save(command, schedule))
    case 'testAutomation':
      return test(command)
    case 'duplicateAutomation':
      return withSchedule(command.scheduleId, async (schedule) =>
        ok({ type: 'duplicateAutomation', scheduleId: (await copySchedule(schedule)).id })
      )
    case 'deleteAutomation':
      return withSchedule(command.scheduleId, async ({ id }) => {
        await deleteSchedule(id)
        return ok({ type: 'deleteAutomation' })
      })
    case 'setAutomationSuggests':
      return withSchedule(command.scheduleId, ({ id }) => {
        useSchedules.getState().update(id, { suggestImprovements: command.suggests })
        return Promise.resolve(ok({ type: 'setAutomationSuggests' }))
      })
    case 'answerAutomationImprovement':
      return withSchedule(command.scheduleId, (schedule) => answerImprovement(command, schedule))
    case 'setSchedulesPaused':
      if (useSchedules.getState().isAllPaused !== command.paused) setAllPaused(command.paused)
      return ok({ type: 'setSchedulesPaused' })
    case 'getAutomationProposal': {
      if (!localThread(command.threadId)) return noThread(command.threadId)
      const item = proposalIn(command.threadId, command.proposalId)
      if (!item) return failure('notFound', 'That request is no longer there.')
      return ok({ type: 'getAutomationProposal', proposal: await toProposalView(item) })
    }
    case 'answerAutomationProposal':
      return answerProposal(command)
    case 'listBotTriggers':
      return botTriggers()
  }
}
