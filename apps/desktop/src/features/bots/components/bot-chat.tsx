import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useWorkspace } from '@/features/workspace/store'
import { setThreadUnread } from '@/features/workspace/utils'
import type { Bot } from '@/lib/ipc'
import { MessageSquareIcon } from 'lucide-react'
import { ensureBotChat } from '../utils'
import { chatOf } from '../views'

export const BotChat = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()
  const chatId = useWorkspace((state) => chatOf(state.threads, bot.id)?.id ?? null)
  const isUnread = useWorkspace((state) => chatOf(state.threads, bot.id)?.unread === true)

  useEffect(() => {
    if (chatId === null) ensureBotChat(bot)
  }, [chatId, bot])

  useEffect(() => {
    if (isUnread && chatId !== null) setThreadUnread(chatId, false)
  }, [isUnread, chatId])

  const name = bot.name
  return (
    <div className='flex h-full flex-col'>
      <header className='flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-6'>
        <MessageSquareIcon aria-hidden className='size-4 text-muted-foreground' />
        <h1 className='text-[13.5px] font-medium'>
          <Trans>Chat with {name}</Trans>
        </h1>
        <p className='truncate text-[12.5px] text-muted-foreground'>
          <Trans>It reads its soul and memory first, and starts workers for code changes.</Trans>
        </p>
      </header>
      <div data-shortcut-context='thread' className='min-h-0 flex-1'>
        {chatId === null ? null : (
          <ThreadChat key={chatId} threadId={chatId} autoFocus layout='card' placeholder={t`Message ${name}`} />
        )}
      </div>
    </div>
  )
}
