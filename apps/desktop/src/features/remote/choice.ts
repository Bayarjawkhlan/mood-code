import type { CommandOf, Outcome } from '@mood-code/protocol'
import { isReadOnlyJob } from '@/features/jobs/store'
import { capabilitiesOf, useProviders } from '@/features/models/store'
import { pickerModels } from '@/features/models/utils'
import { applyChoice, threadChoice } from '@/features/threads/utils'
import type { Thread } from '@/features/workspace/types'
import type { ProviderInstance } from '@/lib/ipc'
import { movableInstances, nextChoice, toThreadChoice } from './choice-views'
import { CATALOG_WAIT_MS } from './constants'
import { failure, localThread, noThread, ok } from './lookup'
import { providerViews } from './new-thread'

// The model menu lists only loaded catalogs, so the phone waits briefly for the rest.
export const loadCatalogs = async (ids?: ReadonlyArray<string>) => {
  const { instances, catalogs, loadCatalog } = useProviders.getState()
  const missing = instances.filter(
    (instance) => instance.enabled && !catalogs[instance.id] && (ids?.includes(instance.id) ?? true)
  )
  if (missing.length === 0) return
  await Promise.race([
    Promise.all(missing.map((instance) => loadCatalog(instance.id))),
    new Promise((resolve) => setTimeout(resolve, CATALOG_WAIT_MS))
  ])
}

const catalogOf = (instance: ProviderInstance) => useProviders.getState().catalogs[instance.id]

const modelsOf = (instance: ProviderInstance) => pickerModels(instance, catalogOf(instance))

const instancesFor = (thread: Thread) =>
  movableInstances(
    useProviders.getState().instances,
    { agent: thread.agent, instanceId: threadChoice(thread).instanceId },
    capabilitiesOf(thread.agent)?.moveSession === true
  )

const canChangeAccess = (thread: Thread) => thread.asks === undefined && !isReadOnlyJob(thread.id)

const setChoice = async (command: CommandOf<'setThreadChoice'>): Promise<Outcome> => {
  const { threadId, model, access } = command
  if (model) await loadCatalogs([model.providerId])
  const thread = localThread(threadId)
  if (!thread) return noThread(threadId)
  const next = nextChoice(
    threadChoice(thread),
    { model, access },
    {
      agent: thread.agent,
      instances: instancesFor(thread),
      modelsOf,
      catalogOf,
      canChangeAccess: canChangeAccess(thread)
    }
  )
  if (!next.ok) return failure(next.code, next.message)
  const problem = await applyChoice(thread.id, next.choice)
  if (problem !== null) return failure('invalidState', problem)
  return ok({ type: 'setThreadChoice', choice: toThreadChoice(next.choice) })
}

export const handleChoiceCommand = async (
  command: CommandOf<'getThreadChoice' | 'setThreadChoice'>
): Promise<Outcome> => {
  const thread = localThread(command.threadId)
  if (!thread) return noThread(command.threadId)
  if (command.type === 'setThreadChoice') return setChoice(command)
  const instances = instancesFor(thread)
  await loadCatalogs(instances.map((instance) => instance.id))
  return ok({
    type: 'getThreadChoice',
    choice: toThreadChoice(threadChoice(localThread(thread.id) ?? thread)),
    providers: providerViews(instances, modelsOf),
    canChangeAccess: canChangeAccess(thread)
  })
}
