import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ServiceRow } from '@/features/connections/components/service-row'
import { githubSignIn } from '@/features/connections/utils'
import { ScmMark } from '@/features/source-control/components/scm-mark'
import { useSourceControl } from '@/features/source-control/store'
import { installProvider, loadProvider, signInProvider } from '@/features/source-control/utils'
import { runInSetup } from '../utils'

export const GithubSetupRow = () => {
  const { t } = useLingui()
  const status = useSourceControl((state) => state.providers.github)
  const isInstalling = useSourceControl((state) => state.installing.github !== undefined)

  const [isChecking, setIsChecking] = useState(false)

  const state = status?.state.type
  const isWaiting = state === 'signedOut' || state === 'missing' || state === 'needsSetup'

  // Only after somebody asked: a check runs the GitHub CLI.
  useEffect(() => {
    if (!isWaiting) return
    const recheck = () => void loadProvider('github')
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [isWaiting])

  const handleCheck = async () => {
    setIsChecking(true)
    await loadProvider('github')
    setIsChecking(false)
  }

  return (
    <ServiceRow
      mark={<ScmMark icon='github' tone={null} className='size-4' />}
      name='GitHub'
      badge={null}
      lines={[
        t`Pull requests, checks and issues, through GitHub’s own command-line tool.`,
        ...(status ? [githubSignIn(status)] : [])
      ]}
      uses={[]}
      actions={
        <>
          {state === 'signedOut' ? (
            <Button size='sm' variant='outline' onClick={() => runInSetup(() => signInProvider('github'))}>
              <Trans>Sign in</Trans>
            </Button>
          ) : null}
          {state === 'missing' ? (
            <Button
              size='sm'
              variant='outline'
              disabled={isInstalling}
              onClick={() => runInSetup(() => installProvider('github'))}
            >
              {isInstalling ? <Spinner /> : null}
              <Trans>Install</Trans>
            </Button>
          ) : null}
          {state === 'signedIn' ? null : (
            <Button
              size='sm'
              variant={isWaiting ? 'ghost' : 'outline'}
              disabled={isChecking}
              onClick={() => void handleCheck()}
            >
              {isChecking ? <Spinner /> : null}
              {status ? <Trans>Check again</Trans> : <Trans>Connect…</Trans>}
            </Button>
          )}
        </>
      }
    />
  )
}
