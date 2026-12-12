import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useCallback, useEffect, useState } from 'react'
import { Segmented } from '@/components/segmented'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { setThreadUnread } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { MessageSquareIcon, ShieldIcon } from 'lucide-react'
import { CHAT_FILTERS } from '../constants'
import type { ChatFilter } from '../types'
import { ensureBotChat, sourceTag } from '../utils'
import { chatFilterOf, chatOf } from '../views'
import { SourceTag } from './source-tag'

export const BotChat = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()

  const chatId = useWorkspace((state) => chatOf(state.threads, bot.id)?.id ?? null)
  const isUnread = useWorkspace((state) => chatOf(state.threads, bot.id)?.unread === true)

  const [filter, setFilter] = useState<ChatFilter>('all')

  useEffect(() => {
    if (chatId === null) ensureBotChat(bot)
  }, [chatId, bot])

  useEffect(() => {
    if (isUnread && chatId !== null) setThreadUnread(chatId, false)
  }, [isUnread, chatId])

  const turnFilter = useCallback(
    (prompt: UserItem | null) => filter === 'all' || chatFilterOf(prompt) === filter,
    [filter]
  )

  const promptHeader = useCallback((prompt: UserItem) => <RequestLine prompt={prompt} />, [])

  const name = bot.name
  return (
    <div className='flex h-full flex-col'>
      <header className='flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-6'>
        <MessageSquareIcon aria-hidden className='size-4 text-muted-foreground' />
        <h1 className='shrink-0 text-[13.5px] font-medium'>
          <Trans>Chat with {name}</Trans>
        </h1>
        <p className='min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground'>
          <Trans>Every request, from any channel, lands here.</Trans>
        </p>
        <Segmented<ChatFilter> value={filter} options={CHAT_FILTERS} onChange={setFilter} label={t`Show`} />
      </header>
      <div data-shortcut-context='thread' className='min-h-0 flex-1'>
        {chatId === null ? null : (
          <ThreadChat
            key={chatId}
            threadId={chatId}
            autoFocus
            layout='card'
            placeholder={t`Message ${name}`}
            turnFilter={filter === 'all' ? undefined : turnFilter}
            promptHeader={promptHeader}
          />
        )}
      </div>
    </div>
  )
}

const RequestLine = ({ prompt }: { prompt: UserItem }) => {
  const translate = useTranslate()

  const { request } = prompt
  const channel = chatFilterOf(prompt)
  if (!request) {
    return (
      <p className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
        <SourceTag tag={channel === 'triggers' ? sourceTag('trigger') : sourceTag('chat')} />
        {channel === 'triggers' ? <Trans>trigger</Trans> : <Trans>You</Trans>}
      </p>
    )
  }
  const who = request.requester === null ? null : `@${request.requester}`
  const where = request.reference ?? ''
  const trigger = request.trigger ?? ''
  const url = request.url
  const level = ACCESS_OPTIONS.find((option) => option.id === request.access)?.label
  const access = level ? translate(level) : null
  return (
    <p className='flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground'>
      <SourceTag tag={sourceTag(request.source)} />
      {request.trigger !== null && request.reference === null ? (
        <Trans>{trigger} · trigger</Trans>
      ) : request.trigger !== null ? (
        <Trans>
          {trigger} · {where}
        </Trans>
      ) : who === null ? (
        <span>{where}</span>
      ) : (
        <Trans>
          {who} on {where}
        </Trans>
      )}
      {url === null ? null : (
        <button type='button' onClick={() => void openUrl(url)} className='text-signal hover:underline'>
          <Trans>Open</Trans>
        </button>
      )}
      {request.asker === null || access === null ? null : (
        <span className='flex items-center gap-1 text-ok'>
          <ShieldIcon aria-hidden className='size-3' />
          {request.asker === 'owner' ? <Trans>you · {access}</Trans> : <Trans>on Who can ask · {access}</Trans>}
        </span>
      )}
      {request.asker === null && request.requester !== null && access !== null ? (
        <span className='flex items-center gap-1 text-warn'>
          <ShieldIcon aria-hidden className='size-3' />
          <Trans>not on Who can ask · {access}</Trans>
        </span>
      ) : null}
    </p>
  )
}
