import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { Access } from '@/lib/ipc'

type AccessPickerProps = { value: Access; onChange: (access: Access) => void; isCompact?: boolean }

export const AccessPicker = ({ value, onChange, isCompact }: AccessPickerProps) => {
  const [isOpen, setIsOpen] = useState(false)
  const [isConfirmingFull, setIsConfirmingFull] = useState(false)

  const handleValueChange = (next: string) => {
    const option = ACCESS_OPTIONS.find((candidate) => candidate.id === next)
    if (!option) return
    if (option.id === 'full' && value !== 'full') {
      setIsOpen(false)
      setIsConfirmingFull(true)
      return
    }
    onChange(option.id)
  }

  const handleConfirmFull = () => {
    setIsConfirmingFull(false)
    onChange('full')
  }

  const current = ACCESS_OPTIONS.find((option) => option.id === value) ?? ACCESS_OPTIONS[1]
  const CurrentIcon = current.icon
  const label = `Permissions: ${current.label}`
  const trigger = (
    <PopoverTrigger asChild>
      <Button
        variant="ghost"
        size={isCompact ? 'icon-xs' : 'xs'}
        aria-label={label}
        className="text-muted-foreground hover:text-foreground"
      >
        <CurrentIcon />
        {isCompact ? null : (
          <>
            {current.label}
            <ChevronDownIcon className="opacity-60" />
          </>
        )}
      </Button>
    </PopoverTrigger>
  )
  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        {isCompact ? (
          <IconTooltip label={label} side="top">
            {trigger}
          </IconTooltip>
        ) : (
          trigger
        )}
        <PopoverContent side="top" align="end" className="flex w-72 flex-col gap-2.5 p-3">
          <div className="text-xs font-medium text-muted-foreground">Permissions</div>
          <ToggleGroup
            type="single"
            size="sm"
            spacing={0}
            value={value}
            onValueChange={handleValueChange}
            aria-label="Access level"
            className="grid w-full grid-cols-4 rounded-md bg-muted/50 p-0.5"
          >
            {ACCESS_OPTIONS.map((option) => (
              <IconTooltip key={option.id} label={option.label}>
                <ToggleGroupItem
                  value={option.id}
                  aria-label={option.label}
                  className="h-7 w-full rounded-[5px]! text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground"
                >
                  <option.icon className="size-3.5" />
                </ToggleGroupItem>
              </IconTooltip>
            ))}
          </ToggleGroup>
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] font-medium">{current.label}</span>
            <span className="text-xs text-muted-foreground">{current.description}</span>
          </div>
        </PopoverContent>
      </Popover>
      <AlertDialog open={isConfirmingFull} onOpenChange={setIsConfirmingFull}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to Full access?</AlertDialogTitle>
            <AlertDialogDescription>
              The agent will run commands and edit files anywhere your account can reach, without asking first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmFull}>
              Use Full access
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
