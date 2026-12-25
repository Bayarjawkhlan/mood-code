import type { CommandResult, ErrorCode, Outcome } from '@mood-code/protocol'
import { useEnvironments } from '@/features/environments/store'
import { useWorkspace } from '@/features/workspace/store'
import { isLocal } from './desktop'

export const ok = (result: CommandResult): Outcome => ({ status: 'ok', result })

export const failure = (code: ErrorCode, message: string): Outcome => ({
  status: 'error',
  error: { code, message, retryable: false }
})

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// A phone sees remote environments' threads too: this desktop relays to them (spec _root/0033, AC-9).
export const liveThread = (threadId: string) =>
  useWorkspace.getState().threads.find((thread) => thread.id === threadId && thread.archivedAt === null)

export const localThread = (threadId: string) => {
  const thread = liveThread(threadId)
  return thread && isLocal(thread) ? thread : undefined
}

export const projectOf = (projectId: string) =>
  useWorkspace.getState().projects.find((candidate) => candidate.id === projectId && isLocal(candidate))

export const environmentNameOf = (environmentId: string | undefined) =>
  environmentId === undefined
    ? {}
    : {
        environmentName:
          useEnvironments.getState().environments.find((environment) => environment.id === environmentId)?.name ??
          environmentId
      }

export const noThread = (threadId: string) => failure('notFound', `No thread ${threadId}`)
export const noProject = (projectId: string) => failure('notFound', `No project ${projectId}`)
