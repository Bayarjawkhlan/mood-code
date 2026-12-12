import { Trans, useLingui } from '@lingui/react/macro'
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
import { useTranslate } from '@/lib/i18n'
import type { Access } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon } from 'lucide-react'

type AccessPickerProps = { value: Access; onChange: (access: Access) => void; isCompact?: boolean }

const AccessNotches = ({ level }: { level: number }) => (
  <span aria-hidden className='flex h-2.5 shrink-0 items-stretch gap-px'>
    {ACCESS_OPTIONS.map((option, index) => (
      <span key={option.id} className={cn('w-[3px] bg-current', index > level && 'opacity-25')} />
    ))}
  </span>
)

export const AccessPicker = ({ value, onChange, isCompact }: AccessPickerProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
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

  const found = ACCESS_OPTIONS.findIndex((option) => option.id === value)
  const level = found === -1 ? 1 : found
  const current = ACCESS_OPTIONS[level] ?? ACCESS_OPTIONS[1]
  const currentLabel = translate(current.label)
  const label = t`Permissions: ${currentLabel}`
  const trigger = (
    <PopoverTrigger asChild>
      <Button
        variant='ghost'
        size={isCompact ? 'icon-xs' : 'xs'}
        aria-label={label}
        className='text-muted-foreground hover:text-foreground'
      >
        <AccessNotches level={level} />
        {isCompact ? null : (
          <>
            {currentLabel}
            <ChevronDownIcon className='opacity-60' />
          </>
        )}
      </Button>
    </PopoverTrigger>
  )
  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        {isCompact ? (
          <IconTooltip label={label} side='top'>
            {trigger}
          </IconTooltip>
        ) : (
          trigger
        )}
        <PopoverContent side='top' align='end' className='flex w-72 flex-col gap-2.5 p-3'>
          <div className='text-xs font-medium text-muted-foreground'>
            <Trans>Permissions</Trans>
          </div>
          <ToggleGroup
            type='single'
            size='sm'
            spacing={0}
            value={value}
            onValueChange={handleValueChange}
            aria-label={t`Access level`}
            className='grid w-full grid-cols-4 rounded-md bg-muted/50 p-0.5'
          >
            {ACCESS_OPTIONS.map((option) => (
              <IconTooltip key={option.id} label={translate(option.label)}>
                <ToggleGroupItem
                  value={option.id}
                  aria-label={translate(option.label)}
                  className='h-7 w-full rounded-[5px]! text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
                >
                  <option.icon className='size-3.5' />
                </ToggleGroupItem>
              </IconTooltip>
            ))}
          </ToggleGroup>
          <div className='flex flex-col gap-0.5'>
            <span className='text-[13px] font-medium'>{currentLabel}</span>
            <span className='text-xs text-muted-foreground'>{translate(current.description)}</span>
          </div>
        </PopoverContent>
      </Popover>
      <AlertDialog open={isConfirmingFull} onOpenChange={setIsConfirmingFull}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Switch to Full access?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                The agent will run commands and edit files anywhere your account can reach, without asking first.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={handleConfirmFull}>
              <Trans>Use Full access</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
