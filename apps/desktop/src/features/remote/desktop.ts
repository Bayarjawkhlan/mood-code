import type { Outcome } from '@mood-code/protocol'
import type { RemoteProviders } from '@/features/environments/types'
import { useProviders } from '@/features/models/store'
import { useApprovals, useQuestions } from '@/features/threads/store'
import {
  answerQuestion,
  changeChoice,
  isRunning,
  projectThreadChoice,
  startThread,
  submitPrompt,
  toComposerImages
} from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { addProjectAt } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { sliceWhole } from '@/lib/utils'
import { DESKTOP_THREAD_MAX_BYTES } from './constants'
import { fitThread, parseChoice, parsePrompt, pendingList, threadHead } from './desktop-sync'
import type { DesktopCommand, DesktopInput } from './types'

// A thread mirrored from another environment is never served on: a client talks to the machine that runs it.
export const isLocal = (value: { environmentId?: string }) => value.environmentId === undefined

const remoteProviders = (): RemoteProviders => {
  const { instances, statuses, catalogs, lastChoice } = useProviders.getState()
  return {
    instances,
    statuses: Object.values(statuses),
    models: Object.fromEntries(Object.entries(catalogs).map(([id, catalog]) => [id, catalog.models])),
    lastChoice
  }
}

// Model menus on a client list only what this machine has loaded, so a sync loads the rest.
const loadMissingCatalogs = () => {
  const { instances, catalogs, catalogLoads, loadCatalog } = useProviders.getState()
  for (const instance of instances) {
    if (instance.enabled && !catalogs[instance.id] && catalogLoads[instance.id] === undefined) {
      void loadCatalog(instance.id)
    }
  }
}

const ok = (result: Extract<Outcome, { status: 'ok' }>['result']): Outcome => ({ status: 'ok', result })

const failure = (code: 'notFound' | 'badRequest' | 'invalidState', message: string): Outcome => ({
  status: 'error',
  error: { code, message, retryable: false }
})

const localThreads = () => useWorkspace.getState().threads.filter(isLocal)

const localProjects = () => useWorkspace.getState().projects.filter(isLocal)

const findLocalThread = (threadId: string) => localThreads().find((thread) => thread.id === threadId)

export const desktopInput = (watched: ReadonlySet<string>): DesktopInput => ({
  threads: localThreads(),
  projects: localProjects(),
  approvals: useApprovals.getState().byThread,
  questions: useQuestions.getState().byThread,
  providers: remoteProviders(),
  watched
})

export const handleDesktopCommand = async (command: DesktopCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'desktopSync': {
      loadMissingCatalogs()
      const input = desktopInput(new Set())
      const pending = pendingList(input)
      return ok({
        type: 'desktopSync',
        projects: [...input.projects],
        threads: input.threads.map(threadHead),
        pending,
        providers: input.providers
      })
    }
    case 'desktopThread': {
      const thread = findLocalThread(command.threadId)
      if (!thread) return failure('notFound', `No thread ${command.threadId}`)
      const fitted = fitThread(thread, DESKTOP_THREAD_MAX_BYTES)
      return ok({ type: 'desktopThread', thread: fitted.thread, omitted: fitted.omitted })
    }
    case 'desktopSend': {
      const thread = findLocalThread(command.threadId)
      if (!thread) return failure('notFound', `No thread ${command.threadId}`)
      const prompt = parsePrompt(command.prompt)
      if (!prompt) return failure('badRequest', 'That prompt is not valid.')
      if (prompt.text.trim() === '' && prompt.images.length === 0) return failure('badRequest', 'The prompt is empty.')
      const disposition = isRunning(thread) ? 'queued' : 'sent'
      if (!submitPrompt(thread.id, { text: prompt.text, images: toComposerImages(prompt), attachments: [] })) {
        return failure('invalidState', 'The computer did not accept that prompt.')
      }
      return ok({ type: 'desktopSend', disposition })
    }
    case 'desktopStart': {
      const project = localProjects().find((candidate) => candidate.id === command.projectId)
      if (!project) return failure('notFound', `No project ${command.projectId}`)
      const prompt = parsePrompt(command.prompt)
      if (!prompt) return failure('badRequest', 'That prompt is not valid.')
      if (prompt.text.trim() === '' && prompt.images.length === 0) return failure('badRequest', 'The prompt is empty.')
      const choice = parseChoice(command.choice) ?? projectThreadChoice(project, Date.now())
      const submission = { text: prompt.text, images: toComposerImages(prompt), attachments: [] }
      return ok({ type: 'desktopStart', threadId: startThread(project.id, choice, submission).id })
    }
    case 'desktopSetChoice': {
      const thread = findLocalThread(command.threadId)
      if (!thread) return failure('notFound', `No thread ${command.threadId}`)
      const choice = parseChoice(command.choice)
      if (!choice) return failure('badRequest', 'That model choice is not valid.')
      await changeChoice(thread.id, choice)
      return ok({ type: 'desktopSetChoice' })
    }
    case 'desktopAnswerQuestion': {
      const asked = useQuestions.getState().byThread[command.threadId] ?? []
      const question = asked.find((pending) => pending.requestId === command.requestId)
      if (!question) return failure('notFound', 'That question was already answered.')
      if (command.answers !== null && command.answers.length !== question.questions.length) {
        return failure('badRequest', 'Every question needs an answer.')
      }
      await answerQuestion(command.threadId, command.requestId, command.answers)
      return ok({ type: 'desktopAnswerQuestion' })
    }
    case 'desktopMirror': {
      let folder: string
      try {
        folder = await ipc.remoteMirrorFolder(command.projectId)
      } catch (error) {
        return failure('badRequest', String(error))
      }
      const project = localProjects().find((candidate) => candidate.path === folder) ?? addProjectAt(folder)
      const name = sliceWhole(command.name.trim(), 120) || project.name
      if (project.mirror !== true || project.name !== name) {
        useWorkspace.getState().updateProject(project.id, { mirror: true, name })
      }
      return ok({ type: 'desktopMirror', projectId: project.id, path: folder })
    }
    case 'desktopProjectAdd': {
      let folder: string
      try {
        folder = await ipc.remoteProjectFolder(command.path)
      } catch (error) {
        return failure('badRequest', String(error))
      }
      return ok({ type: 'desktopProjectAdd', project: addProjectAt(folder) })
    }
  }
}
