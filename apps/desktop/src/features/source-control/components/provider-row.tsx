import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import type { ScmProvider, ScmProviderStatus } from '@/lib/ipc'
import { DownloadIcon, ExternalLinkIcon, LogInIcon, SquareTerminalIcon } from 'lucide-react'
import { PROVIDER_INFO } from '../constants'
import { useSourceControl } from '../store'
import type { MarkTone } from '../types'
import { installProvider, setProviderEnabled, showInstallTerminal, signInProvider } from '../utils'
import { ScmMark } from './scm-mark'

const Command = ({ text }: { text: string }) => (
  <code
    title={text}
    className='inline-block max-w-full truncate rounded bg-muted px-1 py-px align-bottom font-mono text-[11px] text-foreground select-text'
  >
    {text}
  </code>
)

const summary = (status: ScmProviderStatus | undefined, isInstalling: boolean): ReactNode => {
  if (isInstalling) return t`Installing in a terminal tab. It turns on when the command-line tool is found.`
  if (!status) return t`Checking…`
  switch (status.state.type) {
    case 'missing':
      return status.install ? (
        <Trans>
          Not installed. Install runs <Command text={status.install} />
        </Trans>
      ) : (
        t`Not installed, and Homebrew was not found. Get it from its download page.`
      )
    case 'needsSetup': {
      const { detail } = status.state
      return (
        <Trans>
          {detail} Install runs <Command text={status.install ?? ''} />
        </Trans>
      )
    }
    case 'signedOut':
      return t`Installed. Sign in to use it.`
    case 'signedIn': {
      const { account } = status.state
      return account ? t`Signed in as ${account}` : t`Signed in`
    }
    case 'unknown': {
      const { detail } = status.state
      return t`Could not check the sign-in: ${detail}`
    }
  }
}

const toneOf = (status: ScmProviderStatus | undefined, isEnabled: boolean): MarkTone => {
  if (!status || !isEnabled) return 'off'
  switch (status.state.type) {
    case 'signedIn':
      return 'ready'
    case 'signedOut':
    case 'unknown':
    case 'needsSetup':
      return 'attention'
    case 'missing':
      return 'off'
  }
}

export const ProviderRow = ({ provider }: { provider: ScmProvider }) => {
  const translate = useTranslate()
  const status = useSourceControl((state) => state.providers[provider])
  const isInstalling = useSourceControl((state) => state.installing[provider] !== undefined)
  const isEnabled = useSettings((state) => state.scmProviders.includes(provider))

  const info = PROVIDER_INFO[provider]
  const { cli } = info
  const id = `scm-${provider}`
  const state = status?.state.type
  const needsInstall = state === 'missing' || state === 'needsSetup'
  const canSignIn = state === 'signedOut' || state === 'unknown'
  return (
    <div className='flex items-center gap-6 px-4 py-3'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <div className='flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-5'>
          <ScmMark icon={provider} tone={toneOf(status, isEnabled)} />
          <label htmlFor={id} className='font-medium text-foreground'>
            {info.name}
          </label>
          {status?.version ? (
            <code className='font-mono text-xs text-muted-foreground tabular-nums'>
              {info.cli} {status.version}
            </code>
          ) : null}
          {state === 'signedOut' ? (
            <Badge variant='outline' className='text-[11px] text-muted-foreground'>
              <Trans>Not signed in</Trans>
            </Badge>
          ) : null}
        </div>
        <div id={`${id}-description`} className='text-xs leading-5 text-pretty text-muted-foreground'>
          {summary(status, isInstalling)}
          {info.uses && !isInstalling ? ` · ${translate(info.uses)}` : ''}
        </div>
      </div>
      <div className='flex shrink-0 items-center gap-2'>
        {isInstalling ? (
          <>
            <Button variant='ghost' size='sm' onClick={() => showInstallTerminal(provider)}>
              <SquareTerminalIcon data-icon='inline-start' />
              <Trans>Show terminal</Trans>
            </Button>
            <span className='flex items-center gap-1.5 text-xs text-muted-foreground' aria-live='polite'>
              <Spinner className='size-3.5' />
              <Trans>Installing…</Trans>
            </span>
          </>
        ) : needsInstall ? (
          <Button variant='outline' size='sm' onClick={() => installProvider(provider)}>
            {status?.install ? (
              <DownloadIcon data-icon='inline-start' />
            ) : (
              <ExternalLinkIcon data-icon='inline-start' />
            )}
            {status?.install ? t`Install` : t`Get ${cli}`}
          </Button>
        ) : canSignIn ? (
          info.note ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant='outline' size='sm' onClick={() => signInProvider(provider)}>
                  <LogInIcon data-icon='inline-start' />
                  <Trans>Sign in</Trans>
                </Button>
              </TooltipTrigger>
              <TooltipContent side='top' className='max-w-64'>
                {translate(info.note)}
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button variant='outline' size='sm' onClick={() => signInProvider(provider)}>
              <LogInIcon data-icon='inline-start' />
              <Trans>Sign in</Trans>
            </Button>
          )
        ) : null}
        <Switch
          id={id}
          aria-describedby={`${id}-description`}
          checked={isEnabled && !isInstalling && !needsInstall}
          disabled={isInstalling || status === undefined}
          onCheckedChange={(checked) => setProviderEnabled(provider, checked)}
          className='ml-1'
        />
      </div>
    </div>
  )
}
