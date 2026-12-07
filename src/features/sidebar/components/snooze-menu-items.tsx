import { ContextMenuItem, ContextMenuShortcut } from '@/components/ui/context-menu'
import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { snoozeChoiceUntil, snoozeChoices, snoozeSession } from '@/features/workspace/utils'

type SnoozeMenuItemsProps = { sessionId: string }

// Mounted only while the menu is open, so the times are read when it opens.
export const SnoozeDropdownItems = ({ sessionId }: SnoozeMenuItemsProps) => {
  const presets = useSettings((state) => state.snoozePresets)

  return snoozeChoices(presets, new Date()).map((choice) => (
    <DropdownMenuItem key={choice.id} onSelect={() => snoozeSession(sessionId, snoozeChoiceUntil(choice))}>
      {choice.label}
      <DropdownMenuShortcut className="tabular-nums">{choice.when}</DropdownMenuShortcut>
    </DropdownMenuItem>
  ))
}

export const SnoozeContextItems = ({ sessionId }: SnoozeMenuItemsProps) => {
  const presets = useSettings((state) => state.snoozePresets)

  return snoozeChoices(presets, new Date()).map((choice) => (
    <ContextMenuItem key={choice.id} onSelect={() => snoozeSession(sessionId, snoozeChoiceUntil(choice))}>
      {choice.label}
      <ContextMenuShortcut className="tabular-nums">{choice.when}</ContextMenuShortcut>
    </ContextMenuItem>
  ))
}
