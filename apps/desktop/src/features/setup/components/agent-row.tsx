import { Trans, useLingui } from '@lingui/react/macro'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { installInTerminal, signInInTerminal, useProviders } from '@/features/models/store'
import { errorMessage, statusLine } from '@/features/models/utils'
import { StatusDot } from '@/features/settings/components/status-dot'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import type { ProviderInstance } from '@/lib/ipc'
import { DownloadIcon, LogInIcon, SquareTerminalIcon } from 'lucide-react'
import { isInstallCommand } from '../agents'
import { runInSetup } from '../utils'

export const AgentRow = ({ instance }: { instance: ProviderInstance }) => {
  const { t } = useLingui()
  const status = useProviders((state) => state.statuses[instance.id])
  const install = useProviders((state) => state.installs[instance.id])

  const update = useProviders((state) => state.update)

  const { displayName } = instance

  const handleTurnOn = async () => {
    try {
      await update(instance.id, { enabled: true })
    } catch (error) {
      const name = displayName
      toast.error(t`Could not turn ${name} on`, { description: errorMessage(error) })
    }
  }

  const isMissing = status?.state === 'notInstalled'
  const signInCommand = status?.state === 'notSignedIn' ? status.signInCommand : null
  const hint = isMissing ? status.installHint : null
  const canInstall = hint !== null && isInstallCommand(hint)
  return (
    <li className='flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 py-2.5'>
      <AgentLogo agent={instance.kind} icon={instance.icon} className='size-5 shrink-0' />
      <div className='flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5'>
        <span className='flex min-w-0 items-baseline gap-1.5 text-[13.5px] font-medium'>
          <span className='truncate'>{displayName}</span>
          {status?.version ? (
            <span className='shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums'>
              v{status.version}
            </span>
          ) : null}
        </span>
        <span className='flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground'>
          <StatusDot state={status?.state} />
          <span role='status' className='shrink-0'>
            {install === 'running' ? t`Installing…` : statusLine(status)}
          </span>
          {hint === null ? null : (
            <code title={hint} className='truncate font-mono text-[11px]'>
              {hint}
            </code>
          )}
        </span>
        {install === 'failed' ? (
          <p role='alert' className='text-xs leading-5 text-destructive'>
            <Trans>The command ended, but {displayName} was not found. Its terminal shows why.</Trans>
          </p>
        ) : null}
      </div>
      {status?.state === 'disabled' ? (
        <Button variant='outline' size='sm' aria-label={t`Turn on ${displayName}`} onClick={() => void handleTurnOn()}>
          <Trans>Turn on</Trans>
        </Button>
      ) : null}
      {canInstall ? (
        <Button
          variant='outline'
          size='sm'
          aria-label={install === 'failed' ? t`Try to install ${displayName} again` : t`Install ${displayName}`}
          disabled={install === 'running'}
          onClick={() => runInSetup(() => installInTerminal(instance, hint))}
        >
          {install === 'running' ? <Spinner data-icon='inline-start' /> : <DownloadIcon data-icon='inline-start' />}
          {install === 'failed' ? <Trans>Try again</Trans> : <Trans>Install</Trans>}
        </Button>
      ) : null}
      {signInCommand ? (
        <Button
          variant='outline'
          size='sm'
          aria-label={instance.kind === 'ollama' ? t`Set up ${displayName}` : t`Sign in to ${displayName}`}
          onClick={() => runInSetup(() => signInInTerminal(instance, signInCommand))}
        >
          {instance.kind === 'ollama' ? (
            <SquareTerminalIcon data-icon='inline-start' />
          ) : (
            <LogInIcon data-icon='inline-start' />
          )}
          {instance.kind === 'ollama' ? <Trans>Run in a terminal</Trans> : <Trans>Sign in</Trans>}
        </Button>
      ) : null}
    </li>
  )
}
