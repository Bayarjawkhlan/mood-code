import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { SettingsCard } from '@/features/settings/components/settings-card'
import type { SettingsRowDef } from '@/features/settings/types'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { RefreshCwIcon } from 'lucide-react'
import { SCM_ROWS } from '../constants'
import { useSourceControl } from '../store'
import { loadProviders } from '../utils'
import { GitRow } from './git-row'
import { ProviderRow } from './provider-row'
import { ScmMark } from './scm-mark'

type GroupProps = { title: string; description?: string; action?: ReactNode; children: ReactNode }

const Group = ({ title, description, action, children }: GroupProps) => (
  <div className='flex flex-col gap-3'>
    <div className='flex items-end gap-3 px-4'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <h3 className='text-[13px] font-medium text-foreground'>{title}</h3>
        {description ? <p className='text-xs text-muted-foreground'>{description}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </div>
)

const BitbucketRow = () => (
  <div className='flex items-center gap-6 px-4 py-3 opacity-80'>
    <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
      <div className='flex items-center gap-2 text-[13px] leading-5'>
        <ScmMark icon='bitbucket' tone='off' />
        <span className='font-medium text-foreground'>Bitbucket</span>
        <Badge variant='secondary' className='text-[11px]'>
          <Trans>Coming soon</Trans>
        </Badge>
      </div>
      <div className='text-xs leading-5 text-muted-foreground'>
        <Trans>Bitbucket has no official command-line tool, so Mood Code cannot sign in to it yet.</Trans>
      </div>
    </div>
  </div>
)

export const SourceControlSection = ({ rows }: { rows: ReadonlyArray<SettingsRowDef> }) => {
  const { t } = useLingui()
  const loadGit = useSourceControl((state) => state.loadGit)

  const [isScanning, setIsScanning] = useState(true)

  useEffect(() => {
    void Promise.all([loadGit({ force: true }), loadProviders()]).then(() => setIsScanning(false))
  }, [loadGit])

  const handleScan = async () => {
    setIsScanning(true)
    await Promise.all([loadGit({ force: true }), loadProviders()])
    setIsScanning(false)
  }

  return (
    <div className='flex flex-col gap-8'>
      <Group
        title={t`Version control`}
        action={
          <IconTooltip label={t`Check again`}>
            <Button
              variant='ghost'
              size='icon-sm'
              aria-label={t`Check again`}
              disabled={isScanning}
              onClick={() => void handleScan()}
              className='text-muted-foreground'
            >
              {isScanning ? <Spinner /> : <RefreshCwIcon />}
            </Button>
          </IconTooltip>
        }
      >
        <div className='divide-y rounded-lg border bg-card'>
          <GitRow />
        </div>
      </Group>

      <Group
        title={t`Source control providers`}
        description={t`The command-line tool Mood Code uses for each host. Switching on a missing one installs it first.`}
      >
        <div className='divide-y rounded-lg border bg-card'>
          {SCM_ROWS.map((row) =>
            row === 'bitbucket' ? <BitbucketRow key={row} /> : <ProviderRow key={row} provider={row} />
          )}
        </div>
      </Group>

      <Group title={t`Commits`}>
        <SettingsCard rows={rows} />
      </Group>
    </div>
  )
}
