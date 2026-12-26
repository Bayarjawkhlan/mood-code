import { t } from '@lingui/core/macro'
import { isOnBotPage } from '@/features/bots/chats'
import { capabilitiesOf } from '@/features/models/store'
import type { Thread, UserItem } from '@/features/workspace/types'
import type { ProviderCapabilities } from '@/lib/ipc'
import { revertBlockedReason } from './utils'

export const rewindBlockedReason = (item: UserItem, { canRewindChat }: { canRewindChat: boolean }) => {
  if (item.imported) return t`Came with the imported session`
  if (!canRewindChat) return revertBlockedReason(item.fileSnapshot)
  if (item.beforeHandoff) return t`Sent to the agent this thread had before a hand-off`
  return item.messageId === null ? t`Sent before rewinding was supported` : null
}

export const forkBlockedReason = (item: UserItem) => {
  if (item.imported) return t`Came with the imported session`
  if (item.beforeHandoff) return t`Sent to the agent this thread had before a hand-off`
  return item.messageId === null ? t`Sent before forking was supported` : null
}

// What the thread allows whether or not a turn runs. A turn on another computer leaves nothing here to go back to.
export const threadActions = (
  thread: Pick<Thread, 'externalId' | 'runsOn' | 'schedule' | 'bot'>,
  capabilities: Pick<ProviderCapabilities, 'fork' | 'rewind'> | null | undefined
) => {
  const isHere = thread.runsOn === undefined
  const isBotPage = isOnBotPage(thread)
  const canFork = capabilities?.fork === true && !isBotPage && thread.externalId !== null
  return {
    // A bot's home chat keeps its name.
    rename: !isBotPage || (thread.bot?.role === 'chat' && thread.bot.side === true),
    pin: !isBotPage && thread.schedule === undefined,
    fork: canFork,
    forkFromPrompt: canFork && isHere,
    rewind: !isHere ? ('none' as const) : capabilities?.rewind === true ? ('chat' as const) : ('filesOnly' as const)
  }
}

export const actionsOf = (thread: Thread) => threadActions(thread, capabilitiesOf(thread.agent))

export const promptActions = (item: UserItem) => ({
  rewind: rewindBlockedReason(item, { canRewindChat: true }) === null,
  restoreFiles: !item.imported && revertBlockedReason(item.fileSnapshot) === null,
  fork: forkBlockedReason(item) === null
})

export const offersSideQuestion = (thread: Thread) =>
  !isOnBotPage(thread) &&
  thread.schedule === undefined &&
  thread.asks === undefined &&
  thread.helper === undefined &&
  capabilitiesOf(thread.agent)?.sideQuestion === true
