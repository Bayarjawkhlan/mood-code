import { Trans, useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { savedPromptsFor } from '@/features/saved-prompts/library'
import { runSavedCommandIn } from '@/features/saved-prompts/utils'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import { cn } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { BookmarkIcon, Columns2Icon, PencilIcon, SettingsIcon, XIcon } from 'lucide-react'
import { MAX_PANES_PER_TAB, MAX_TERMINAL_TITLE_LENGTH } from '../constants'
import type { TerminalTab as Tab } from '../types'
import { renameTerminal } from '../utils'

type TerminalTabProps = {
  tab: Tab
  projectKey: string | null
  root: string | null
  title: string
  isActive: boolean
  onSelect: () => void
  onSplit: () => void
  onClose: () => void
}

export const TerminalTab = ({
  tab,
  projectKey,
  root,
  title,
  isActive,
  onSelect,
  onSplit,
  onClose
}: TerminalTabProps) => {
  const { t } = useLingui()
  const splitKeys = useCommandKeys('terminal.split')
  const savedPrompts = useSettings((state) => state.savedPrompts)

  const renameRequested = useRef(false)
  const [isRenaming, setIsRenaming] = useState(false)

  const handleCommit = (value: string) => {
    if (value.trim() !== title) renameTerminal(tab.id, value)
    setIsRenaming(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      // Restoring the shown name makes the blur that follows save nothing.
      event.currentTarget.value = title
      event.currentTarget.blur()
    }
  }

  // Radix hands focus back to the trigger as the menu closes, which would blur a field opened any earlier.
  const handleMenuCloseFocus = (event: Event) => {
    if (!renameRequested.current) return
    renameRequested.current = false
    event.preventDefault()
    setIsRenaming(true)
  }

  const savedCommands = savedPromptsFor(savedPrompts, 'command', projectKey)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'group flex shrink-0 items-center gap-1 border-r pr-1 pl-3 text-muted-foreground',
            isActive && 'bg-background text-foreground'
          )}
        >
          {isRenaming ? (
            <input
              aria-label={t`Terminal name`}
              defaultValue={title}
              maxLength={MAX_TERMINAL_TITLE_LENGTH}
              placeholder={t`Terminal`}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => handleCommit(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
              className='bg-input-background h-6 w-32 rounded border px-1.5 text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring'
            />
          ) : (
            <button
              type='button'
              role='tab'
              aria-selected={isActive}
              title={t`Double-click to rename`}
              onClick={onSelect}
              onDoubleClick={() => setIsRenaming(true)}
              className='flex h-6 items-center gap-1.5 rounded px-0.5 whitespace-nowrap outline-none focus-visible:ring-1 focus-visible:ring-ring'
            >
              {title}
              {tab.paneIds.length > 1 ? <Columns2Icon aria-label={t`split`} className='size-3' /> : null}
            </button>
          )}
          <IconTooltip label={t`Close ${title}`}>
            <button
              type='button'
              aria-label={t`Close ${title}`}
              onClick={onClose}
              className='flex size-5 items-center justify-center rounded outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring'
            >
              <XIcon className='size-3' />
            </button>
          </IconTooltip>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-48' onCloseAutoFocus={handleMenuCloseFocus}>
        <ContextMenuItem
          onSelect={() => {
            renameRequested.current = true
          }}
        >
          <PencilIcon />
          <Trans>Rename</Trans>
        </ContextMenuItem>
        <ContextMenuItem disabled={tab.paneIds.length >= MAX_PANES_PER_TAB} onSelect={onSplit}>
          <Columns2Icon />
          <Trans>Split Terminal</Trans>
          {splitKeys ? <ContextMenuShortcut>{formatCombo(splitKeys)}</ContextMenuShortcut> : null}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <BookmarkIcon />
            <Trans>Run saved command</Trans>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className='max-w-72 min-w-40'>
            {savedCommands.length === 0 ? (
              <ContextMenuItem disabled>
                <Trans>No saved commands</Trans>
              </ContextMenuItem>
            ) : (
              savedCommands.map((command) => (
                <ContextMenuItem key={command.id} onSelect={() => runSavedCommandIn(tab.activePaneId, command, root)}>
                  <span className='truncate'>{command.name}</span>
                </ContextMenuItem>
              ))
            )}
            {isIdeWindow ? null : (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => useSettingsDialog.getState().open('savedPrompts')}>
                  <SettingsIcon />
                  <Trans>Edit saved prompts…</Trans>
                </ContextMenuItem>
              </>
            )}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem variant='destructive' onSelect={onClose}>
          <XIcon />
          <Trans>Close Terminal</Trans>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
