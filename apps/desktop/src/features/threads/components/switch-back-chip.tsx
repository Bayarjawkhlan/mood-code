import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { ArrowLeftRightIcon } from 'lucide-react'
import { switchBack, useSwitchBackOffer } from '../utils'

type SwitchBackChipProps = { threadId: string }

export const SwitchBackChip = ({ threadId }: SwitchBackChipProps) => {
  const offer = useSwitchBackOffer(threadId)

  if (!offer) return null

  const { homeName } = offer
  return (
    <div role='status' className='mb-2 flex justify-center'>
      <Button
        variant='outline'
        size='xs'
        className='rounded-full text-muted-foreground'
        onClick={() => void switchBack(threadId, { auto: false })}
      >
        <ArrowLeftRightIcon />
        <Trans>
          {homeName} has room again · <span className='text-foreground'>Switch back</span>
        </Trans>
      </Button>
    </div>
  )
}
