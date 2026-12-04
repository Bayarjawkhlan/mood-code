import { useNavigate } from '@tanstack/react-router'
import { useRef } from 'react'

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

import { useShortcuts } from '../store'
import type { Command as AppCommand } from '../types'
import { contextLabel, groupByCategory, keysOf } from '../utils'
import { ComboKeys } from './combo-keys'

export const CommandPalette = () => {
  const navigate = useNavigate()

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

  const groups = groupByCategory(Object.values(commands))
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={handleCloseAutoFocus}
        className="top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>Search for a command to run</DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Type a command…" />
          <CommandList className="max-h-96">
            <CommandEmpty>No command matches.</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.category} heading={group.category}>
                {group.commands.map((command) => {
                  const combo = keysOf(command, overrides)
                  const context = contextLabel(command.when)
                  return (
                    <CommandItem
                      key={command.id}
                      value={command.id}
                      keywords={[command.title, command.category]}
                      onSelect={() => handleSelect(command)}
                    >
                      <span className="truncate">{command.title}</span>
                      {context ? <span className="truncate text-xs text-muted-foreground">{context}</span> : null}
                      <span data-slot="command-shortcut" className="ml-auto flex shrink-0">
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
