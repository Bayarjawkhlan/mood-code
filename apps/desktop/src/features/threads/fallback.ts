import type { InstanceUsage, ModelChoice } from '@/features/models/types'
import type { FallbackEntry } from '@/features/settings/types'
import type { ChatItem, ThreadFallback, UserItem } from '@/features/workspace/types'
import type { Catalog, ProviderInstance } from '@/lib/ipc'

const HANDOFF_REPLIES = 3

// An instance named after its CLI (the default "Claude") reads as just the CLI, never "Claude (Claude)".
export const accountLabel = (displayName: string, provider: string) => {
  const name = displayName.trim()
  if (name === '' || name.toLowerCase() === provider.toLowerCase()) return provider
  return name.toLowerCase().includes(provider.toLowerCase()) ? name : `${provider} (${name})`
}

const isOutOfUsage = (usage: InstanceUsage | undefined, now: number) =>
  usage?.windows.some((limit) => limit.usedFraction >= 1 && (limit.resetsAt === null || limit.resetsAt > now)) === true

export type RoomSource = {
  usage: Record<string, InstanceUsage>
  // Reset times of the limits this thread hit, by instance; null when the CLI gave none and no window had one.
  limits: Record<string, number | null>
  now: number
}

export const hasRoom = (instanceId: string, { usage, limits, now }: RoomSource) => {
  const hit = limits[instanceId]
  if (hit === null || (hit !== undefined && hit > now)) return false
  return !isOutOfUsage(usage[instanceId], now)
}

// Entries after the current account come first, then the ones before it, so a thread walks the chain in order and
// only returns to an earlier entry once that one has room again.
export const nextFallback = (
  chain: ReadonlyArray<FallbackEntry>,
  currentInstanceId: string,
  instances: ReadonlyArray<ProviderInstance>,
  source: RoomSource
) => {
  const start = chain.findIndex((entry) => entry.instanceId === currentInstanceId)
  const ordered = start === -1 ? chain : [...chain.slice(start + 1), ...chain.slice(0, start)]
  for (const entry of ordered) {
    const instance = instances.find((candidate) => candidate.id === entry.instanceId && candidate.enabled)
    if (instance && instance.id !== currentInstanceId && hasRoom(instance.id, source)) return { entry, instance }
  }
  return null
}

// A new thread whose usual account is out of usage starts on the first chain entry with room.
export const newThreadFallback = (
  choice: ModelChoice,
  chain: ReadonlyArray<FallbackEntry>,
  instances: ReadonlyArray<ProviderInstance>,
  usage: Record<string, InstanceUsage>,
  now: number
) => {
  const source = { usage, limits: {}, now }
  if (hasRoom(choice.instanceId, source)) return null
  const next = nextFallback(chain, '', instances, source)
  if (!next || next.instance.id === choice.instanceId) return null
  return entryChoice(next.entry, next.instance, undefined, choice.access)
}

export const entryChoice = (
  entry: FallbackEntry,
  instance: ProviderInstance,
  catalog: Catalog | undefined,
  access: ModelChoice['access']
): ModelChoice => ({
  instanceId: instance.id,
  model: entry.model,
  effort:
    entry.model === null ? null : (catalog?.models.find((model) => model.id === entry.model)?.defaultEffort ?? null),
  fast: false,
  ultracode: false,
  access
})

export const recordLimit = (
  fallback: ThreadFallback | undefined,
  home: { choice: ModelChoice; agent: ThreadFallback['homeAgent'] },
  instanceId: string,
  resetsAt: number | null
): ThreadFallback => ({
  home: fallback?.home ?? home.choice,
  homeAgent: fallback?.homeAgent ?? home.agent,
  limits: { ...fallback?.limits, [instanceId]: resetsAt }
})

// The home account has room again only once its known reset passed; an unknown reset waits for a switch by hand.
export const canSwitchBack = (fallback: ThreadFallback, usage: Record<string, InstanceUsage>, now: number) =>
  fallback.limits[fallback.home.instanceId] !== undefined &&
  hasRoom(fallback.home.instanceId, { usage, limits: fallback.limits, now })

export type HandoffParts = { prompts: Array<string>; replies: Array<string>; interrupted: string | null }

// Earlier hand-offs are left out: the prompts they carried are still in the thread and listed on their own.
export const handoffParts = (items: ReadonlyArray<ChatItem>, interruptedId: string | null): HandoffParts => {
  const prompts = items.filter(
    (item): item is UserItem => item.kind === 'user' && item.handoff !== true && item.id !== interruptedId
  )
  const interrupted = items.find((item): item is UserItem => item.kind === 'user' && item.id === interruptedId)
  const replies = items.flatMap((item) => (item.kind === 'assistant' && item.text.trim() !== '' ? [item.text] : []))
  return {
    prompts: prompts.map((item) => item.text),
    replies: replies.slice(-HANDOFF_REPLIES),
    interrupted: interrupted && interrupted.handoff !== true ? interrupted.text : null
  }
}
