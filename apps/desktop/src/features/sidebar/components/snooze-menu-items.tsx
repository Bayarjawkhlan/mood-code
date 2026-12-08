import { ContextMenuItem, ContextMenuShortcut } from '@/components/ui/context-menu'
import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { snoozeChoiceUntil, snoozeChoices, snoozeThread } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'

type SnoozeMenuItemsProps = { threadId: string }

// Mounted only while the menu is open, so the times are read when it opens.
export const SnoozeDropdownItems = ({ threadId }: SnoozeMenuItemsProps) => {
  const presets = useSettings((state) => state.snoozePresets)
  const now = useNow()
  useDateFormat()

  return snoozeChoices(presets, new Date(now)).map((choice) => (
    <DropdownMenuItem key={choice.id} onSelect={() => snoozeThread(threadId, snoozeChoiceUntil(choice))}>
      {choice.label}
      <DropdownMenuShortcut className='tabular-nums'>{choice.when}</DropdownMenuShortcut>
    </DropdownMenuItem>
  ))
}

export const SnoozeContextItems = ({ threadId }: SnoozeMenuItemsProps) => {
  const presets = useSettings((state) => state.snoozePresets)
  const now = useNow()
  useDateFormat()

  return snoozeChoices(presets, new Date(now)).map((choice) => (
    <ContextMenuItem key={choice.id} onSelect={() => snoozeThread(threadId, snoozeChoiceUntil(choice))}>
      {choice.label}
      <ContextMenuShortcut className='tabular-nums'>{choice.when}</ContextMenuShortcut>
    </ContextMenuItem>
  ))
}
