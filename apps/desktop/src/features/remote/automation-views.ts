import { t } from '@lingui/core/macro'
import type {
  AutomationDetail,
  AutomationDraft,
  AutomationImprovement,
  AutomationPlace,
  AutomationProposalView,
  AutomationTemplateView,
  AutomationWhen as AutomationWhenView
} from '@mood-code/protocol'
import { TEMPLATE_GROUPS } from '@/features/schedules/constants'
import { templateWhenLabel, templateWhereLabel } from '@/features/schedules/labels'
import type { Schedule, ScheduleDraft, ScheduleTemplate } from '@/features/schedules/types'
import { lineDiff } from '@/features/schedules/utils'
import type { PluginAutomation } from '@/features/user-plugins/contributions'
import type { AutomationProposalItem, Project } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import type { AutomationWhen, ScheduleFiles } from '@/lib/ipc'
import { isLocal } from './desktop'
import { fingerprintOf } from './fingerprint'
import { toModelPick } from './new-thread'

const projectAt = (folder: string, projects: ReadonlyArray<Project>) =>
  projects.find((project) => isLocal(project) && project.path === folder)

const placeOf = (folder: string | null, projects: ReadonlyArray<Project>): AutomationPlace => {
  if (folder === null) return { type: 'noFolder' }
  const project = projectAt(folder, projects)
  return project ? { type: 'project', projectId: project.id } : { type: 'folder', path: folder }
}

export const projectIdOf = ({ folder }: Pick<Schedule, 'folder'>, projects: ReadonlyArray<Project>) => {
  const project = folder === null ? undefined : projectAt(folder, projects)
  return project ? { projectId: project.id } : {}
}

// A trigger never holds the manual repeat; an automation without triggers is one that runs by hand.
const toWhenView = (when: AutomationWhen): AutomationWhenView | null => {
  if (when.type !== 'schedule') return when
  const { repeat } = when
  return repeat.type === 'manual' ? null : { type: 'schedule', repeat }
}

export const toDraftView = (draft: ScheduleDraft, projects: ReadonlyArray<Project>): AutomationDraft => ({
  name: draft.name,
  description: draft.description,
  instructions: draft.instructions,
  place: placeOf(draft.folder, projects),
  workspace: draft.workspace,
  runsOn: draft.runsOn,
  choice: toModelPick(draft.choice),
  access: draft.choice.access,
  triggers: draft.triggers.flatMap(({ id, when }) => {
    const view = toWhenView(when)
    return view ? [{ id, when: view }] : []
  }),
  missed: draft.missed,
  overlap: draft.overlap,
  retries: draft.retries,
  timeLimitMinutes: draft.timeLimitMinutes,
  session: draft.session,
  ifAsked: draft.ifAsked,
  tell: draft.tell
})

// Covers what the phone does not see too, such as the check command, so a save never undoes a change made to it here.
export const draftVersion = (draft: ScheduleDraft) => fingerprintOf(JSON.stringify(draft))

const improvementText = ({ instructions, proposed }: ScheduleFiles) => JSON.stringify([instructions, proposed])

export const improvementFingerprint = (files: ScheduleFiles) => fingerprintOf(improvementText(files))

export const toImprovement = async (files: ScheduleFiles): Promise<AutomationImprovement | null> =>
  files.proposed === null
    ? null
    : { lines: lineDiff(files.instructions, files.proposed), fingerprint: await improvementFingerprint(files) }

type DetailFacts = Omit<
  AutomationDetail,
  'draft' | 'problem' | 'hasCheck' | 'suggestsImprovements' | 'webCallToken'
> & {
  projects: ReadonlyArray<Project>
  tokens: ReadonlyArray<string>
}

export const toAutomationDetail = (
  schedule: Schedule,
  draft: ScheduleDraft,
  { projects, tokens, ...facts }: DetailFacts
): AutomationDetail => ({
  ...facts,
  draft: toDraftView(draft, projects),
  problem: schedule.problem,
  hasCheck: draft.check !== null,
  webCallToken: draft.triggers.some(({ when }) => when.type === 'webCall') ? tokens.includes(schedule.id) : null,
  suggestsImprovements: schedule.suggestImprovements
})

export const pluginTemplateId = ({ key }: Pick<PluginAutomation, 'key'>) => `plugin:${key}`

export const toTemplateViews = (
  templates: ReadonlyArray<ScheduleTemplate>,
  fromPlugins: ReadonlyArray<PluginAutomation>
): Array<AutomationTemplateView> => [
  ...TEMPLATE_GROUPS.flatMap((group) =>
    templates
      .filter((template) => template.group === group.id)
      .map((template) => ({
        id: template.id,
        group: group.id,
        groupLabel: translate(group.label),
        name: translate(template.name),
        description: translate(template.description),
        when: templateWhenLabel(template.triggers),
        worksIn: templateWhereLabel(template.workspace),
        needsProject: template.workspace !== 'none',
        check: template.settings?.check?.command ?? null,
        plugin: null
      }))
  ),
  ...fromPlugins.map((item) => ({
    id: pluginTemplateId(item),
    group: 'plugins',
    groupLabel: t`From plugins`,
    name: item.template.title,
    description: item.template.description,
    when: templateWhenLabel([item.when]),
    worksIn: templateWhereLabel(item.template.workspace),
    needsProject: item.template.workspace !== 'none',
    check: null,
    plugin: item.pluginName
  }))
]

const proposalText = ({ id, action, name, sentence, details, scheduleId }: AutomationProposalItem) =>
  JSON.stringify([id, action, name, sentence, details, scheduleId])

export const automationProposalFingerprint = (item: AutomationProposalItem) => fingerprintOf(proposalText(item))

export const toProposalView = async (item: AutomationProposalItem): Promise<AutomationProposalView> => ({
  id: item.id,
  action: item.action,
  status: item.status,
  name: item.name,
  sentence: item.sentence,
  details: item.details.map(({ label, text, isRisky, isExact, isLong }) => ({
    label,
    text,
    ...(isRisky === true && { risky: true }),
    ...(isExact === true && { exact: true }),
    ...(isLong === true && { long: true })
  })),
  scheduleId: item.scheduleId,
  fingerprint: await automationProposalFingerprint(item)
})
