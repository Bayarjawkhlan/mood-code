import { DownloadIcon, ExternalLinkIcon, LogInIcon, SquareTerminalIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettings } from '@/features/settings/store'
import type { ScmProvider, ScmProviderStatus } from '@/lib/ipc'

import { PROVIDER_INFO } from '../constants'
import { useSourceControl } from '../store'
import type { MarkTone } from '../types'
import { installProvider, setProviderEnabled, showInstallTerminal, signInProvider } from '../utils'
import { ScmMark } from './scm-mark'

const Command = ({ text }: { text: string }) => (
  <code
    title={text}
    className="inline-block max-w-full truncate rounded bg-muted px-1 py-px align-bottom font-mono text-[11px] text-foreground select-text"
  >
    {text}
  </code>
)

const summary = (status: ScmProviderStatus | undefined, isInstalling: boolean): ReactNode => {
  if (isInstalling) return 'Installing in a terminal tab. It turns on when the command-line tool is found.'
  if (!status) return 'Checking…'
  switch (status.state.type) {
    case 'missing':
      return status.install ? (
        <>
          Not installed. Install runs <Command text={status.install} />
        </>
      ) : (
        'Not installed, and Homebrew was not found. Get it from its download page.'
      )
    case 'needsSetup':
      return (
        <>
          {status.state.detail} Install runs <Command text={status.install ?? ''} />
        </>
      )
    case 'signedOut':
      return 'Installed. Sign in to use it.'
    case 'signedIn':
      return status.state.account ? `Signed in as ${status.state.account}` : 'Signed in'
    case 'unknown':
      return `Could not check the sign-in: ${status.state.detail}`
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
  const status = useSourceControl((state) => state.providers[provider])
  const isInstalling = useSourceControl((state) => state.installing[provider] !== undefined)
  const isEnabled = useSettings((state) => state.scmProviders.includes(provider))

  const info = PROVIDER_INFO[provider]
  const id = `scm-${provider}`
  const state = status?.state.type
  const needsInstall = state === 'missing' || state === 'needsSetup'
  const canSignIn = state === 'signedOut' || state === 'unknown'
  return (
    <div className="flex items-center gap-6 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-5">
          <ScmMark icon={provider} tone={toneOf(status, isEnabled)} />
          <label htmlFor={id} className="font-medium text-foreground">
            {info.name}
          </label>
          {status?.version ? (
            <code className="font-mono text-xs text-muted-foreground tabular-nums">
              {info.cli} {status.version}
            </code>
          ) : null}
          {state === 'signedOut' ? (
            <Badge variant="outline" className="text-[11px] text-muted-foreground">
              Not signed in
            </Badge>
          ) : null}
        </div>
        <div id={`${id}-description`} className="text-xs leading-5 text-pretty text-muted-foreground">
          {summary(status, isInstalling)}
          {info.uses && !isInstalling ? ` · ${info.uses}` : ''}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {isInstalling ? (
          <>
            <Button variant="ghost" size="sm" onClick={() => showInstallTerminal(provider)}>
              <SquareTerminalIcon data-icon="inline-start" />
              Show terminal
            </Button>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              <Spinner className="size-3.5" />
              Installing…
            </span>
          </>
        ) : needsInstall ? (
          <Button variant="outline" size="sm" onClick={() => installProvider(provider)}>
            {status?.install ? <DownloadIcon data-icon="inline-start" /> : <ExternalLinkIcon data-icon="inline-start" />}
            {status?.install ? 'Install' : `Get ${info.cli}`}
          </Button>
        ) : canSignIn ? (
          info.note ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" onClick={() => signInProvider(provider)}>
                  <LogInIcon data-icon="inline-start" />
                  Sign in
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-64">
                {info.note}
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button variant="outline" size="sm" onClick={() => signInProvider(provider)}>
              <LogInIcon data-icon="inline-start" />
              Sign in
            </Button>
          )
        ) : null}
        <Switch
          id={id}
          aria-describedby={`${id}-description`}
          checked={isEnabled && !isInstalling && !needsInstall}
          disabled={isInstalling || status === undefined}
          onCheckedChange={(checked) => setProviderEnabled(provider, checked)}
          className="ml-1"
        />
      </div>
    </div>
  )
}
