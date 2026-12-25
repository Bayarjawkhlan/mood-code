import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useProviders } from '@/features/models/store'
import { DefaultAgentSelect, DefaultModelSelect } from '@/features/settings/components/default-agent-select'
import { SettingControl } from '@/features/settings/components/setting-control'
import { SettingsGroupHeading, SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettings } from '@/features/settings/store'
import { commitInstanceOf, settingsRow } from '@/features/settings/utils'
import { useTranslate } from '@/lib/i18n'
import { firstAgents, readyInstead } from '../agents'
import { AgentRow } from './agent-row'

const recheck = () =>
  void useProviders
    .getState()
    .detect(undefined, { quiet: true })
    .catch((error: unknown) => console.error('Could not check the agents', error))

export const AgentsStep = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const instances = useProviders((state) => state.instances)
  const statuses = useProviders((state) => state.statuses)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const defaultInstance = useSettings((state) => state.defaultInstance)

  const [isShowingAll, setIsShowingAll] = useState(false)

  // Somebody who installs or signs in elsewhere comes back to this window.
  useEffect(() => {
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [])

  const first = firstAgents(instances, statuses)
  const restCount = instances.length - first.length
  const chosen = commitInstanceOf(defaultAgent, defaultInstance, instances)
  const instead = readyInstead(chosen, instances, statuses)
  const chosenName = chosen?.displayName ?? ''
  const insteadName = instead?.displayName ?? ''
  const access = settingsRow('access')
  return (
    <div className='flex flex-col gap-8'>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Agents</Trans>
        </SettingsGroupHeading>
        {instances.length === 0 ? (
          <p className='py-3 text-xs text-muted-foreground'>
            <Trans>Checking…</Trans>
          </p>
        ) : (
          <ul className='flex flex-col divide-y divide-line border-b border-line'>
            {(isShowingAll ? instances : first).map((instance) => (
              <AgentRow key={instance.id} instance={instance} />
            ))}
          </ul>
        )}
        {restCount > 0 && !isShowingAll ? (
          <Button variant='ghost' size='sm' className='mt-2 self-start' onClick={() => setIsShowingAll(true)}>
            <Plural value={restCount} one='Show # more agent' other='Show # more agents' />
          </Button>
        ) : null}
      </section>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>New threads</Trans>
        </SettingsGroupHeading>
        <SettingsRowFrame
          id='setup-agent'
          title={t`Default agent`}
          description={
            instead ? (
              <span className='text-warn'>
                <Trans>
                  {chosenName} is not ready yet. {insteadName} is.
                </Trans>
              </span>
            ) : (
              t`New threads start with it. Each thread can use another one.`
            )
          }
        >
          <DefaultAgentSelect id='setup-agent' describedBy='setup-agent-description' />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='setup-model'
          title={t`Default model`}
          description={t`CLI default is the one the agent itself starts with.`}
        >
          <DefaultModelSelect id='setup-model' describedBy='setup-model-description' loadsOnOpen />
        </SettingsRowFrame>
        {access ? (
          <SettingsRowFrame
            id='setup-access'
            title={translate(access.title)}
            description={translate(access.description)}
            stacked
          >
            <SettingControl field='access' id='setup-access' describedBy='setup-access-description' />
          </SettingsRowFrame>
        ) : null}
      </section>
    </div>
  )
}
