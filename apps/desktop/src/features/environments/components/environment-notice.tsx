import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { CloudOffIcon } from 'lucide-react'
import { useEnvironment } from '../store'
import { reconnectEnvironment, statusDetail, statusLabel } from '../utils'

type EnvironmentNoticeProps = { environmentId: string }

export const EnvironmentNotice = ({ environmentId }: EnvironmentNoticeProps) => {
  const { t } = useLingui()
  const environment = useEnvironment(environmentId)

  const name = environment?.name ?? t`The other computer`
  const label = environment ? statusLabel(environment.status) : t`Removed`
  const detail = environment ? statusDetail(environment.status) : null
  return (
    <div role='status' className='flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs'>
      <CloudOffIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-foreground'>
          {name}: {label}
        </span>
        <span className='text-muted-foreground'>
          {detail ?? <Trans>You can read this thread; sending waits until the computer is back.</Trans>}
        </span>
      </div>
      {environment ? (
        <Button variant='ghost' size='xs' onClick={() => void reconnectEnvironment(environmentId)}>
          <Trans>Try again</Trans>
        </Button>
      ) : null}
    </div>
  )
}
