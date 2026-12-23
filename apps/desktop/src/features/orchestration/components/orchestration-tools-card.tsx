import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useProviders } from '@/features/models/store'
import { errorMessage, providerLabel } from '@/features/models/utils'
import { SettingsGroupHeading } from '@/features/settings/components/settings-card'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { accountLabel } from '@/features/threads/fallback'
import { ipc } from '@/lib/ipc'
import type { ThreadToolsCheck } from '@/lib/ipc'
import { CheckIcon, MinusIcon, RefreshCwIcon } from 'lucide-react'
import { toolCoverage } from '../coverage'
import type { Coverage } from '../coverage'

type CheckState =
  | { kind: 'none' }
  | { kind: 'running' }
  | { kind: 'works'; result: ThreadToolsCheck }
  | { kind: 'failed'; error: string }

export const OrchestrationToolsCard = () => {
  const { t } = useLingui()

  const instances = useProviders((state) => state.instances)
  const statuses = useProviders((state) => state.statuses)
  const [check, setCheck] = useState<CheckState>({ kind: 'none' })

  const handleCheck = async () => {
    setCheck({ kind: 'running' })
    try {
      setCheck({ kind: 'works', result: await ipc.threadsCheck() })
    } catch (error) {
      setCheck({ kind: 'failed', error: errorMessage(error) })
    }
  }

  const enabled = instances.filter((instance) => instance.enabled)
  return (
    <section aria-label={t`Orchestration tools`} className='flex flex-col gap-2'>
      <SettingsGroupHeading>
        <Trans>Orchestration tools</Trans>
      </SettingsGroupHeading>
      <p className='text-[12.5px] text-pretty text-muted-foreground'>
        <Trans>
          Every thread gets these tools from Mood Code, so its agent can start sub-threads, wait for them and answer
          them. There is nothing to install.
        </Trans>
      </p>
      <div className='rounded-sm border border-line'>
        {enabled.length === 0 ? (
          <p className='px-3 py-2.5 text-xs text-muted-foreground'>
            <Trans>No agent is turned on. Turn one on in Providers.</Trans>
          </p>
        ) : (
          <ul className='divide-y divide-line'>
            {enabled.map((instance) => {
              const coverage = toolCoverage(instance.kind, statuses[instance.id])
              return (
                <li key={instance.id} className='flex items-center gap-2.5 px-3 py-2 text-[13px]'>
                  <AgentLogo agent={instance.kind} icon={instance.icon} />
                  <span className='min-w-0 flex-1 truncate'>
                    {accountLabel(instance.displayName, providerLabel(instance.kind))}
                  </span>
                  <span className='flex min-w-0 items-center gap-1.5 text-right text-xs text-muted-foreground'>
                    {coverage === 'yes' ? (
                      <CheckIcon aria-hidden className='size-3.5 shrink-0 text-git-added' />
                    ) : coverage === 'checking' ? null : (
                      <MinusIcon aria-hidden className='size-3.5 shrink-0' />
                    )}
                    <CoverageText coverage={coverage} />
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        <div className='flex items-center gap-3 border-t border-line px-3 py-2'>
          <span role='status' className='min-w-0 flex-1 text-xs break-words text-muted-foreground'>
            <CheckResult check={check} />
          </span>
          <Button size='sm' variant='secondary' disabled={check.kind === 'running'} onClick={() => void handleCheck()}>
            {check.kind === 'running' ? (
              <Spinner data-icon='inline-start' />
            ) : (
              <RefreshCwIcon data-icon='inline-start' />
            )}
            <Trans>Check again</Trans>
          </Button>
        </div>
      </div>
    </section>
  )
}

const CoverageText = ({ coverage }: { coverage: Coverage }) => {
  switch (coverage) {
    case 'yes':
      return <Trans>Gets the tools</Trans>
    case 'checking':
      return <Trans>Checking…</Trans>
    case 'sharedServer':
      return <Trans>No tools: one OpenCode server runs all threads, so it cannot tell which one is asking</Trans>
    case 'notSignedIn':
      return <Trans>No tools until you sign in</Trans>
    case 'notInstalled':
      return <Trans>No tools: the agent is not installed</Trans>
  }
}

const CheckResult = ({ check }: { check: CheckState }) => {
  switch (check.kind) {
    case 'none':
      return <Trans>The check starts the tool server and lists its tools.</Trans>
    case 'running':
      return <Trans>Starting the tool server…</Trans>
    case 'works': {
      const count = check.result.tools.length
      const { version } = check.result
      return (
        <span title={check.result.tools.join(', ')}>
          <Trans>
            It works: {count} tools, version {version}.
          </Trans>
        </span>
      )
    }
    case 'failed': {
      const { error } = check
      return (
        <span className='text-destructive'>
          <Trans>The tool server does not work: {error}</Trans>
        </span>
      )
    }
  }
}
