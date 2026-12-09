import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { useKeepAwake } from '@/features/threads/store'
import { EllipsisIcon } from 'lucide-react'
import { BarButton } from './bar-button'

export const MoreMenu = () => {
  const { t } = useLingui()
  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)
  const isHeld = useKeepAwake((state) => state.isHeld)

  const [isOpen, setIsOpen] = useState(false)

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <BarButton
          label={isHeld ? t`More · Keeping this Mac awake` : t`More`}
          side='right'
          isActive={isOpen}
          className='relative size-8'
        >
          <EllipsisIcon />
          {isHeld ? (
            <span aria-hidden className='absolute top-1.5 right-1.5 size-1.5 rounded-full bg-[#61afef]' />
          ) : null}
        </BarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='right' align='end' className='min-w-64'>
        <DropdownMenuCheckboxItem
          checked={keepAwake}
          onCheckedChange={(checked) => update({ keepAwake: checked })}
          className='items-start'
        >
          <span className='flex flex-col gap-0.5'>
            <Trans>Keep this Mac awake while agents work</Trans>
            {isHeld ? (
              <span className='text-xs text-muted-foreground'>
                <Trans>Holding the Mac awake</Trans>
              </span>
            ) : null}
          </span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
