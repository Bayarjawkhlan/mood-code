import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { useBots } from '@/features/bots/store'
import { KeyServiceRow } from '@/features/connections/components/key-service-row'
import { KEY_SERVICES } from '@/features/connections/constants'
import { usesOf } from '@/features/connections/uses'
import { TestNotificationRow } from '@/features/notifications/components/test-notification-row'
import { useSchedules } from '@/features/schedules/store'
import { SettingsGroupHeading } from '@/features/settings/components/settings-card'
import { DictationRows } from './dictation-rows'
import { GithubSetupRow } from './github-setup-row'
import { LanguagesProgress } from './languages-progress'
import { SuggestionsRow } from './suggestions-row'

export const ExtrasStep = () => {
  const { t } = useLingui()
  const bots = useBots((state) => state.bots)
  const schedules = useSchedules((state) => state.schedules)

  const world = useMemo(() => ({ bots, schedules }), [bots, schedules])
  return (
    <div className='flex flex-col gap-8'>
      <LanguagesProgress />
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Services</Trans>
        </SettingsGroupHeading>
        <div className='settings-rows'>
          <GithubSetupRow />
          {KEY_SERVICES.map((service) => (
            <KeyServiceRow key={service} service={service} uses={usesOf(service, world)} />
          ))}
        </div>
      </section>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Editor</Trans>
        </SettingsGroupHeading>
        <div className='settings-rows'>
          <SuggestionsRow />
        </div>
      </section>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Dictation</Trans>
        </SettingsGroupHeading>
        <DictationRows />
      </section>
      <section className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Notifications</Trans>
        </SettingsGroupHeading>
        <TestNotificationRow
          title={t`System notifications`}
          about={t`Mood Code tells you when a thread is done, failed or needs you while you are in another app. The test asks the system to allow it.`}
        />
      </section>
    </div>
  )
}
