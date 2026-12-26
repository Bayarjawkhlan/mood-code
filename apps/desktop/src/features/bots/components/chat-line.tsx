import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { CONTEXT_PARTS, DROPDOWN_PARTS } from '@/features/sidebar/components/menu-parts'
import type { MenuParts } from '@/features/sidebar/components/menu-parts'
import { threadRingState } from '@/features/sidebar/utils'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import type { Thread } from '@/features/workspace/types'
import { lastActivityAt, renameThread, setThreadUnread } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon, MailIcon, MailOpenIcon, PencilIcon } from 'lucide-react'
import { setChatSettled } from '../chat-threads'
import { TITLE_MAX_CHARS } from '../constants'
import { RenameDialog } from './rename-dialog'

type ChatLineProps = {
  chat: Thread
  // The home chat keeps its name and cannot be settled.
  isHome: boolean
  isOpen: boolean
  now: number
  onOpen: () => void
  className?: string
}

export const ChatLine = ({ chat, isHome, isOpen, now, onOpen, className }: ChatLineProps) => {
  const { t } = useLingui()
  const needsApproval = useNeedsApproval(chat.id)
  const needsInput = useNeedsInput(chat.id)
  useDateFormat()

  const [isRenaming, setIsRenaming] = useState(false)

  const title = isHome ? t`Home chat` : chat.title === '' ? t`New chat` : chat.title
  const row = (
    <div
      className={cn(
        'group/chat relative flex h-7 min-w-0 shrink-0 items-center gap-2 rounded-[3px] px-2 text-[13px] text-fg2 hover:bg-raise/60 hover:text-foreground has-data-[state=open]:bg-raise/60 data-[state=open]:bg-raise/60',
        isOpen && 'bg-raise text-foreground',
        className
      )}
    >
      <button
        type='button'
        aria-label={chat.unread ? t`${title}, unread` : title}
        aria-current={isOpen ? 'page' : undefined}
        onClick={onOpen}
        className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
      />
      <StatusRing
        state={threadRingState(chat, needsApproval || needsInput)}
        className='pointer-events-none size-3 shrink-0'
      />
      <span
        title={title}
        className={cn('pointer-events-none min-w-0 flex-1 truncate', chat.unread && 'font-medium text-foreground')}
      >
        {title}
      </span>
      {chat.items.length === 0 ? null : (
        <span
          className={cn(
            'pointer-events-none shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums',
            !isHome && 'group-focus-within/chat:hidden group-hover/chat:hidden'
          )}
        >
          {timeAgo(lastActivityAt(chat), now)}
        </span>
      )}
      {isHome ? null : (
        <span className='relative hidden group-focus-within/chat:flex group-hover/chat:flex has-[[aria-expanded=true]]:flex'>
          <DropdownMenu>
            <IconTooltip label={t`Chat options`}>
              <DropdownMenuTrigger asChild>
                <button type='button' aria-label={t`${title} options`} className='icon-action'>
                  <EllipsisIcon />
                </button>
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align='start' side='right' className='min-w-44'>
              <ChatMenuItems parts={DROPDOWN_PARTS} chat={chat} onRename={() => setIsRenaming(true)} />
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      )}
    </div>
  )
  if (isHome) return row
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
        <ContextMenuContent className='min-w-44'>
          <ChatMenuItems parts={CONTEXT_PARTS} chat={chat} onRename={() => setIsRenaming(true)} />
        </ContextMenuContent>
      </ContextMenu>
      {isRenaming ? (
        <RenameDialog
          title={t`Rename chat`}
          description={t`Only the title here changes.`}
          value={chat.title}
          maxLength={TITLE_MAX_CHARS}
          onSave={(value) => renameThread(chat.id, value)}
          onClose={() => setIsRenaming(false)}
        />
      ) : null}
    </>
  )
}

type ChatMenuItemsProps = { parts: MenuParts; chat: Thread; onRename: () => void }

const ChatMenuItems = ({ parts: { Group, Item }, chat, onRename }: ChatMenuItemsProps) => {
  const isSettled = chat.settledAt !== null
  return (
    <Group>
      <Item onSelect={onRename}>
        <PencilIcon />
        <Trans>Rename…</Trans>
      </Item>
      <Item onSelect={() => setThreadUnread(chat.id, !chat.unread)}>
        {chat.unread ? <MailOpenIcon /> : <MailIcon />}
        {chat.unread ? <Trans>Mark as read</Trans> : <Trans>Mark as unread</Trans>}
      </Item>
      <Item onSelect={() => setChatSettled(chat.id, !isSettled)}>
        {isSettled ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
        {isSettled ? <Trans>Reopen</Trans> : <Trans>Settle</Trans>}
      </Item>
    </Group>
  )
}
