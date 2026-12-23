import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { searchText, useTranslate } from '@/lib/i18n'
import { CATEGORY_LABELS } from '../constants'
import { useShortcuts } from '../store'
import type { Command as AppCommand } from '../types'
import { contextLabel, keysOf, paletteGroups } from '../utils'
import { ComboKeys } from './combo-keys'

export const CommandPalette = () => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const translate = useTranslate()

  const isOpen = useShortcuts((state) => state.paletteOpen)
  const setOpen = useShortcuts((state) => state.setPaletteOpen)
  const commands = useShortcuts((state) => state.commands)
  const overrides = useShortcuts((state) => state.overrides)

  const pendingRef = useRef<AppCommand | null>(null)

  const handleSelect = (command: AppCommand) => {
    pendingRef.current = command
    setOpen(false)
  }

  const handleCloseAutoFocus = () => {
    const command = pendingRef.current
    pendingRef.current = null
    if (!command) return
    // Radix returns focus to where the palette opened from right after this handler; the command runs there.
    setTimeout(() => command.run({ target: document.activeElement, navigate }), 0)
  }

  const groups = paletteGroups(Object.values(commands))
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={handleCloseAutoFocus}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>
            <Trans>Command palette</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Search for a command to run</Trans>
          </DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder={t`Type a command…`} />
          <CommandList className='max-h-96'>
            <CommandEmpty>
              <Trans>No command matches.</Trans>
            </CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.key} heading={translate(group.heading)}>
                {group.commands.map((command) => {
                  const combo = keysOf(command, overrides)
                  const context = contextLabel(command.when)
                  return (
                    <CommandItem
                      key={command.id}
                      value={command.id}
                      keywords={[
                        searchText(command.title),
                        searchText(CATEGORY_LABELS[command.category]),
                        command.source ?? ''
                      ]}
                      onSelect={() => handleSelect(command)}
                    >
                      <span className='truncate'>{translate(command.title)}</span>
                      {context ? <span className='truncate text-xs text-muted-foreground'>{context}</span> : null}
                      <span data-slot='command-shortcut' className='ml-auto flex shrink-0'>
                        {combo ? <ComboKeys combo={combo} /> : null}
                      </span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
