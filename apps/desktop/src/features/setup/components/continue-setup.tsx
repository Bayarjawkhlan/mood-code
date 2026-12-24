import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { BarButton } from '@/features/shell/components/bar-button'
import { ListChecksIcon } from 'lucide-react'
import { openSetup } from '../open'
import { useSetup } from '../store'

export const ContinueSetup = ({ isCollapsed }: { isCollapsed: boolean }) => {
  const { t } = useLingui()
  const navigate = useNavigate()
  const isDone = useSetup((state) => state.isDone)

  if (isDone) return null

  const handleClick = () => openSetup(navigate)

  return isCollapsed ? (
    <BarButton label={t`Continue setup`} side='right' className='size-8' onClick={handleClick}>
      <ListChecksIcon />
    </BarButton>
  ) : (
    <button
      type='button'
      onClick={handleClick}
      className='flex h-7 w-full items-center gap-2 rounded-[3px] px-2 text-[12.5px] text-fg2 focus-ring hover:bg-raise/60 hover:text-foreground'
    >
      <ListChecksIcon aria-hidden className='size-3.5 shrink-0' />
      <Trans>Continue setup</Trans>
    </button>
  )
}
