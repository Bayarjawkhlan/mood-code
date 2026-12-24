import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { pickNames } from '../picks'
import type { Picking } from '../use-picking'

type PickBarProps = {
  picking: Picking
  place: string
  isLocked: boolean
  // What has to be answered first. It stands where the button to add them would be.
  question?: ReactNode
  onAdd: () => void
}

export const PickBar = ({ picking: { picks, isAdding, setPicks }, place, isLocked, question, onAdd }: PickBarProps) => {
  const { t } = useLingui()
  if (picks.length === 0) return null
  const { all, shown, more } = pickNames(picks, place)
  const names = shown.join(', ')
  return (
    <div className='flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3'>
      <div className='mr-auto flex min-w-0 flex-col gap-0.5 text-[13px] text-muted-foreground'>
        <p title={all.join(', ')} className='wrap-anywhere text-foreground tabular-nums'>
          {more === 0 ? t`Picked: ${names}` : t`Picked: ${names} and ${more} more`}
        </p>
        {question ? null : (
          <p>
            <Trans>They wait in Pending until you queue them.</Trans>
          </p>
        )}
      </div>
      <Button size='sm' variant='ghost' disabled={isLocked} onClick={() => setPicks([])}>
        <Trans>Pick none</Trans>
      </Button>
      {question ?? (
        <Button size='sm' disabled={isLocked} onClick={onAdd}>
          {isAdding ? <Spinner /> : null}
          <Plural value={picks.length} one='Add # job' other='Add # jobs' />
        </Button>
      )}
    </div>
  )
}
