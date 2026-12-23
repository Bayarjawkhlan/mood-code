import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useShallow } from 'zustand/react/shallow'
import { useCallback, useEffect, useState } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useWorkspace } from '@/features/workspace/store'
import type { UserItem } from '@/features/workspace/types'
import { setThreadUnread } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import type { Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpRightIcon, MessageSquareIcon, ShieldIcon } from 'lucide-react'
import { ensureBotChat, setChatSettled } from '../chat-threads'
import { githubLink, homeChatOf, liveChatsOf } from '../chats'
import { CHAT_FILTERS } from '../constants'
import { useBots } from '../store'
import type { ChatFilter } from '../types'
import { sourceTag } from '../utils'
import { chatFilterOf } from '../views'
import { SourceTag } from './source-tag'

export const BotChat = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()

  const openId = useBots((state) => state.openChats[bot.id] ?? null)
  const chat = useWorkspace(
    useShallow((state) => {
      const live = liveChatsOf(state.threads, bot.id)
      const found = live.find((thread) => thread.id === openId) ?? homeChatOf(state.threads, bot.id)
      if (!found) return null
      const { id, title, unread, settledAt } = found
      const link = found.bot?.role === 'chat' ? found.bot : undefined
      return {
        id,
        title,
        unread,
        isSettled: settledAt !== null,
        isSide: link?.side === true,
        about: link?.about ?? null
      }
    })
  )
  const chatId = chat?.id ?? null
  const isUnread = chat?.unread === true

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
  const isSide = chat?.isSide === true
  const link = githubLink(chat?.about ?? null)
  return (
    <div className='flex h-full flex-col'>
      <header className='flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-6'>
        <MessageSquareIcon aria-hidden className='size-4 text-muted-foreground' />
        <h1 className={cn('truncate text-[13.5px] font-medium', !isSide && 'shrink-0')}>
          {!isSide ? <Trans>Chat with {name}</Trans> : chat.title === '' ? <Trans>New chat</Trans> : chat.title}
        </h1>
        {isSide ? (
          <span className='flex-1' />
        ) : (
          <p className='min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground'>
            <Trans>What you ask here and what scheduled triggers bring. GitHub requests get a chat each.</Trans>
          </p>
        )}
        {link === null ? null : (
          <Button size='sm' variant='ghost' onClick={() => void openUrl(link)}>
            <ArrowUpRightIcon data-icon='inline-start' />
            <Trans>Open on GitHub</Trans>
          </Button>
        )}
        {isSide && chatId !== null ? (
          <Button size='sm' variant='secondary' onClick={() => setChatSettled(chatId, !chat.isSettled)}>
            {chat.isSettled ? <Trans>Reopen</Trans> : <Trans>Settle</Trans>}
          </Button>
        ) : (
          <Segmented<ChatFilter> value={filter} options={CHAT_FILTERS} onChange={setFilter} label={t`Show`} />
        )}
      </header>
      <div data-shortcut-context='thread' className='min-h-0 flex-1'>
        {chatId === null ? null : (
          <ThreadChat
            key={chatId}
            threadId={chatId}
            autoFocus
            layout='card'
            placeholder={t`Message ${name}`}
            turnFilter={isSide || filter === 'all' ? undefined : turnFilter}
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
          {request.asker === 'owner' || request.asker === 'ownEvent' ? (
            <Trans>you · {access}</Trans>
          ) : (
            <Trans>on Who can ask · {access}</Trans>
          )}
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
