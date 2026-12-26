import { canBeReadOnly } from '@/features/jobs/helpers'
import type { ProviderInstance } from '@/lib/ipc'
import { CHEAPEST_MODEL } from './constants'
import type { FallbackEntry, Settings } from './types'
import { hasSmallModel } from './utils'

export type WriterKind = keyof typeof CHEAPEST_MODEL

type WriterPick = { agent: WriterKind; instanceId: string } | { agent: 'default'; instanceId: '' }

const WRITER_KINDS = Object.keys(CHEAPEST_MODEL).filter((kind): kind is WriterKind => kind in CHEAPEST_MODEL)

export const writerAccounts = (instances: ReadonlyArray<ProviderInstance>) =>
  WRITER_KINDS.flatMap((kind) => instances.filter((instance) => instance.kind === kind && instance.enabled))

export const reviewerAccounts = (instances: ReadonlyArray<ProviderInstance>) =>
  instances.filter((instance) => instance.enabled && canBeReadOnly(instance.kind))

export const addableFallbacks = (chain: ReadonlyArray<FallbackEntry>, instances: ReadonlyArray<ProviderInstance>) =>
  instances.filter((instance) => instance.enabled && !chain.some((entry) => entry.instanceId === instance.id))

const writerPick = (instance: ProviderInstance | undefined): WriterPick =>
  instance && hasSmallModel(instance.kind)
    ? { agent: instance.kind, instanceId: instance.id }
    : { agent: 'default', instanceId: '' }

// Another account never keeps the model of the one before it.
export const commitWriterPatch = (instance: ProviderInstance | undefined): Partial<Settings> => {
  const { agent, instanceId } = writerPick(instance)
  return { commitAgent: agent, commitInstance: instanceId, commitModel: '' }
}

export const titleWriterPatch = (instance: ProviderInstance | undefined): Partial<Settings> => {
  const { agent, instanceId } = writerPick(instance)
  return { titleAgent: agent, titleInstance: instanceId, titleModel: '' }
}

export const reviewerPatch = (instance: ProviderInstance | undefined): Partial<Settings> => ({
  jobReviewer: instance?.id ?? '',
  jobReviewerModel: ''
})
