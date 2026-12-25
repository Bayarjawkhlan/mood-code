import type { ErrorCode, ModelPick, ThreadChoice } from '@mood-code/protocol'
import type { ModelChoice } from '@/features/models/types'
import { choiceForModel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import type { Access, AgentKind, Catalog, CatalogModel, ProviderInstance } from '@/lib/ipc'

export const toThreadChoice = ({ instanceId, model, effort, access }: ModelChoice): ThreadChoice => ({
  providerId: instanceId,
  model,
  effort,
  access
})

export type Offered = {
  agent: AgentKind
  // The accounts the thread can go on with, as the desktop's picker lets it.
  instances: ReadonlyArray<ProviderInstance>
  modelsOf: (instance: ProviderInstance) => ReadonlyArray<CatalogModel>
  catalogOf: (instance: ProviderInstance) => Catalog | undefined
  canChangeAccess: boolean
  noAccount?: string
}

type Change = { model?: ModelPick; access?: Access }

type NextChoice = { ok: true; choice: ModelChoice } | { ok: false; code: ErrorCode; message: string }

const refuse = (code: ErrorCode, message: string): NextChoice => ({ ok: false, code, message })

export const movableInstances = (
  instances: ReadonlyArray<ProviderInstance>,
  thread: { agent: AgentKind; instanceId: string },
  canMoveSession: boolean
) =>
  instances.filter(
    (instance) =>
      instance.enabled && instance.kind === thread.agent && (instance.id === thread.instanceId || canMoveSession)
  )

const withModel = (current: ModelChoice, pick: ModelPick, offered: Offered): NextChoice => {
  const instance = offered.instances.find((candidate) => candidate.id === pick.providerId)
  if (!instance)
    return refuse(
      'invalidState',
      offered.noAccount ?? 'This thread cannot go on with that account. Start a new thread for it.'
    )
  const isSame = pick.providerId === current.instanceId && pick.model === current.model
  if (pick.model === null) {
    if (pick.effort !== null) return refuse('badRequest', 'Pick a model to set its effort.')
    if (isSame) return { ok: true, choice: { ...current, effort: null } }
    const choice = { ...current, instanceId: instance.id, model: null, effort: null, fast: false, ultracode: false }
    return { ok: true, choice }
  }
  const model = offered.modelsOf(instance).find((candidate) => candidate.id === pick.model)
  if (!model) {
    const keeps = isSame && (pick.effort === null || pick.effort === current.effort)
    if (keeps) return { ok: true, choice: { ...current, effort: pick.effort } }
    return refuse('badRequest', 'That model is not available on this computer.')
  }
  if (pick.effort !== null && !model.efforts.includes(pick.effort)) {
    return refuse('badRequest', `${model.displayName} has no such effort.`)
  }
  const choice = choiceForModel(current, instance, model, offered.catalogOf(instance))
  return { ok: true, choice: { ...choice, effort: pick.effort } }
}

export const nextChoice = (current: ModelChoice, { model, access }: Change, offered: Offered): NextChoice => {
  if (model === undefined && access === undefined) return refuse('badRequest', 'Nothing to change.')
  const picked: NextChoice = model === undefined ? { ok: true, choice: current } : withModel(current, model, offered)
  if (!picked.ok || access === undefined) return picked
  if (!ACCESS_OPTIONS.some((option) => option.id === access)) return refuse('badRequest', 'No such access level.')
  if (!offered.canChangeAccess && access !== current.access) {
    return refuse('invalidState', 'The agent of this thread can only read.')
  }
  return { ok: true, choice: { ...picked.choice, access } }
}
