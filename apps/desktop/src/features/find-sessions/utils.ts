import { t } from '@lingui/core/macro'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { choiceProvider, defaultChoice, usableChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ChatItem, Project } from '@/features/workspace/types'
import { titleFromPrompt } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { CliTranscript, FoundSession, ProviderInstance } from '@/lib/ipc'
import { CLI_SOURCE_INFO } from './constants'
import { accountFor, canResumeHere, importContext, importedThreadOf, sourceLabel, transcriptItems } from './sessions'

const importChoice = (transcript: CliTranscript, agent: ProviderInstance['kind']): ModelChoice => {
  const { instances } = useProviders.getState()
  const { access } = useSettings.getState()
  const account = accountFor(agent, transcript.configDir, instances)
  const choice = { ...defaultChoice(agent), access }
  return account ? { ...choice, instanceId: account.id } : usableChoice(choice)
}

const importedNotice = (label: string, resumed: boolean): ChatItem => ({
  id: newId(),
  kind: 'notice',
  tone: 'info',
  text: resumed
    ? t`Imported from ${label}. The next prompt continues the same ${label} session.`
    : t`Imported from ${label}. The next prompt starts a new session with this history as context.`
})

export type ImportRequest = { session: FoundSession; project: Project | null }

export const importSession = async ({ session, project }: ImportRequest, resume: boolean) => {
  const existing = importedThreadOf(useWorkspace.getState().threads, session)
  if (existing) return { threadId: existing.id, isNew: false }
  const agent = CLI_SOURCE_INFO[session.source].agent
  if (agent === null) throw new Error(t`Mood Code cannot read this agent's sessions yet.`)
  const transcript = await ipc.cliHistoryTranscript(session.source, session.id)
  const again = importedThreadOf(useWorkspace.getState().threads, session)
  if (again) return { threadId: again.id, isNew: false }
  const resumed = resume && canResumeHere(transcript, useProviders.getState().instances)
  const label = sourceLabel(session.source)
  const firstPrompt = transcript.entries.find((entry) => entry.type === 'prompt')?.text ?? session.firstPrompt
  const workspace = useWorkspace.getState()
  // With the CLI's accounts all turned off the choice moves to another agent, which then takes the hand-off.
  const choice = importChoice(transcript, agent)
  const thread = workspace.createThread(project?.id ?? null, choiceProvider(choice), choice)
  const cwd = resumed || (project === null && transcript.cwdExists) ? transcript.cwd : null
  workspace.updateThread(thread.id, {
    title: titleFromPrompt(firstPrompt),
    externalId: resumed ? session.id : null,
    runsOn: undefined,
    ...(cwd !== null && { cwd }),
    imported: { source: session.source, sessionId: session.id, resumed, importedAt: Date.now() },
    items: [
      ...transcriptItems(transcript.entries),
      importedNotice(label, resumed),
      ...(resumed
        ? []
        : [
            {
              id: newId(),
              kind: 'handoff',
              text: importContext(transcript),
              target: t`a new session`,
              sendAt: null
            } satisfies ChatItem
          ])
    ]
  })
  return { threadId: thread.id, isNew: true }
}
