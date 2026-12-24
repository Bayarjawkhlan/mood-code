import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useBots } from '@/features/bots/store'
import { useSchedules } from '@/features/schedules/store'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { ScmMark } from '@/features/source-control/components/scm-mark'
import { useSourceControl } from '@/features/source-control/store'
import { loadProvider } from '@/features/source-control/utils'
import { useNow } from '@/hooks/use-now'
import { timeAgo, useDateFormat } from '@/lib/dates'
import type { ScmProviderStatus } from '@/lib/ipc'
import type { ConnectionUse } from '../uses'
import { ServiceRow } from './service-row'

const NOW_TICK_MS = 30_000

const signIn = (status: ScmProviderStatus | undefined) => {
  if (!status) return t`Checking…`
  switch (status.state.type) {
    case 'signedIn': {
      const { account } = status.state
      return account ? t`Signed in as ${account}` : t`Signed in`
    }
    case 'signedOut':
      return t`The GitHub CLI is not signed in.`
    case 'missing':
      return t`The GitHub CLI is not installed.`
    case 'needsSetup':
      return status.state.detail
    case 'unknown': {
      const { detail } = status.state
      return t`Could not check the sign-in: ${detail}`
    }
  }
}

export const GithubRow = ({ uses }: { uses: ReadonlyArray<ConnectionUse> }) => {
  const status = useSourceControl((state) => state.providers.github)
  const isOn = useSettings((state) => state.scmProviders.includes('github'))
  const channels = useBots((state) => state.github)
  const automations = useSchedules((state) => state.status?.github ?? null)

  useDateFormat()

  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const [isTesting, setTesting] = useState(false)
  const now = useNow(NOW_TICK_MS)

  useEffect(() => {
    let isCurrent = true
    void loadProvider('github').then((next) => {
      if (isCurrent && next?.state.type === 'signedIn') setCheckedAt(Date.now())
    })
    return () => {
      isCurrent = false
    }
  }, [])

  const handleTest = async () => {
    setTesting(true)
    const next = await loadProvider('github')
    setTesting(false)
    if (next?.state.type === 'signedIn') {
      setCheckedAt(Date.now())
      toast.success(t`GitHub answers`)
    } else {
      toast.error(t`GitHub did not answer as it should`)
    }
  }

  const isSignedIn = status?.state.type === 'signedIn'
  const lastContact = Math.max(
    checkedAt ?? 0,
    automations?.checkedAt ?? 0,
    ...Object.values(channels).map((channel) => channel.checkedAt ?? 0)
  )
  const contact = lastContact === 0 ? null : timeAgo(lastContact, now)
  return (
    <ServiceRow
      mark={<ScmMark icon='github' tone={!isOn ? 'off' : isSignedIn ? 'ready' : 'attention'} />}
      name='GitHub'
      badge={isOn ? null : t`Switched off`}
      lines={[signIn(status), ...(contact === null ? [] : [t`Last contact: ${contact}`])]}
      uses={isOn && isSignedIn ? uses : []}
      actions={
        <>
          <Button size='sm' variant='outline' disabled={isTesting} onClick={() => void handleTest()}>
            {isTesting ? <Spinner /> : null}
            <Trans>Test</Trans>
          </Button>
          <Button size='sm' variant='outline' onClick={() => useSettingsPage.getState().open('sourceControl')}>
            <Trans>Source control settings</Trans>
          </Button>
        </>
      }
    />
  )
}
