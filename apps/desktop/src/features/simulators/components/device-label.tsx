import { useTranslate } from '@/lib/i18n'
import type { SimDevice } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { KIND_ICON, STATE_LABEL } from '../constants'

type DeviceLabelProps = { device: SimDevice; showRuntime: boolean; className?: string }

export const DeviceLabel = ({ device, showRuntime, className }: DeviceLabelProps) => {
  const translate = useTranslate()
  const Icon = KIND_ICON[device.kind]
  const stateLabel = STATE_LABEL[device.state]
  const state = stateLabel ? translate(stateLabel) : null
  return (
    <span className={cn('flex min-w-0 items-center gap-2.5 text-[13px]', className)}>
      <Icon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
      <span className='truncate text-foreground'>{device.name}</span>
      {showRuntime && device.runtime ? (
        <span className='shrink-0 text-xs text-muted-foreground'>{device.runtime}</span>
      ) : null}
      {state ? (
        <span className='flex shrink-0 items-center gap-1.5 rounded-sm border border-line px-2 py-px text-[11px] text-muted-foreground'>
          <span
            aria-hidden
            className={cn('size-1.5 rounded-full', device.state === 'booted' ? 'bg-git-added' : 'bg-git-modified')}
          />
          {state}
        </span>
      ) : null}
    </span>
  )
}
