import { Trans, useLingui } from '@lingui/react/macro'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CodeIcon, ZapIcon } from 'lucide-react'

type PickerFooterProps = {
  showFast: boolean
  fast: boolean
  fastBlocker: string | null
  showUltracode: boolean
  ultracode: boolean
  onFastChange: (fast: boolean) => void
  onUltracodeChange: (ultracode: boolean) => void
}

export const PickerFooter = ({
  showFast,
  fast,
  fastBlocker,
  showUltracode,
  ultracode,
  onFastChange,
  onUltracodeChange
}: PickerFooterProps) => {
  const { t } = useLingui()
  const speed = (
    <ToggleGroup
      type='single'
      size='sm'
      spacing={0}
      value={fast && !fastBlocker ? 'fast' : 'standard'}
      onValueChange={(value) => {
        if (value) onFastChange(value === 'fast')
      }}
      disabled={fastBlocker !== null}
      aria-label={t`Speed`}
      className='rounded-md bg-muted/50 p-0.5'
    >
      <ToggleGroupItem
        value='standard'
        className='h-6 rounded-[5px]! px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
      >
        <Trans>Standard</Trans>
      </ToggleGroupItem>
      <ToggleGroupItem
        value='fast'
        className='h-6 rounded-[5px]! px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
      >
        <ZapIcon className='size-3' />
        <Trans>Fast</Trans>
      </ToggleGroupItem>
    </ToggleGroup>
  )

  return (
    <div className='flex h-11 items-center gap-2 border-t px-2'>
      {!showFast ? null : fastBlocker ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className='rounded-md focus-ring'>
              {speed}
            </span>
          </TooltipTrigger>
          <TooltipContent side='top'>{fastBlocker}</TooltipContent>
        </Tooltip>
      ) : (
        speed
      )}

      {showUltracode ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size='sm'
              pressed={ultracode}
              onPressedChange={onUltracodeChange}
              aria-label='Ultracode'
              className='h-7 gap-1.5 rounded-md bg-muted/50 px-2 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
            >
              <CodeIcon className='size-3' />
              Ultracode
            </Toggle>
          </TooltipTrigger>
          <TooltipContent side='top'>{t`Claude's Ultracode mode for this thread`}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}
