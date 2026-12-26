import { useLingui } from '@lingui/react/macro'
import type { HelperRole } from '@mood-code/protocol'
import { Redirect, useLocalSearchParams } from 'expo-router'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { accountOf, choosable, useAccountModels } from '@/features/settings/models'
import { ChoiceRow, Footnote, Notice } from '@/features/settings/rows'
import { HELPERS } from '@/features/settings/server-rows'
import { ServerNotice, applyServerSetting, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'

const isHelper = (role: string | undefined): role is HelperRole => role !== undefined && role in HELPERS

export default function HelperScreen() {
  const { role } = useLocalSearchParams<{ role?: string }>()
  return isHelper(role) ? <Helper role={role} /> : <Redirect href='/settings' />
}

function Helper({ role }: { role: HelperRole }) {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const helper = settings?.agents?.helpers.find((candidate) => candidate.role === role)
  const providerId = helper?.providerId ?? null
  const { models, error } = useAccountModels(providerId === null ? [] : [providerId])
  const { label, description, usual, usualModel } = HELPERS[role]

  const choose = (nextProvider: string | null, model: string | null) =>
    void applyServerSetting({ setting: 'helper', role, providerId: nextProvider, model })

  const accountIds = helper ? [...helper.choices] : []
  if (providerId !== null && !accountIds.includes(providerId)) accountIds.push(providerId)
  const list = providerId === null ? [] : choosable(models[providerId], helper?.model ?? null)

  return (
    <SettingsPage title={t(label)}>
      <ServerNotice connected={connected} supported={supported} />
      {helper && settings ? (
        <>
          <SectionHeader title={t`Account`} />
          <GroupCard>
            <ChoiceRow
              label={t(usual)}
              selected={providerId === null}
              separator={accountIds.length > 0}
              onSelect={() => choose(null, null)}
            />
            {accountIds.map((id, index) => (
              <ChoiceRow
                key={id}
                label={accountOf(settings, id)?.name ?? t`An account that is gone`}
                selected={providerId === id}
                separator={index < accountIds.length - 1}
                onSelect={() => choose(id, null)}
              />
            ))}
          </GroupCard>
          <Footnote>{t(description)}</Footnote>
          {providerId === null ? null : (
            <>
              <SectionHeader title={t`Model`} />
              {error === null ? null : <Notice title={t`Could not load the models`} message={error} />}
              <GroupCard>
                <ChoiceRow
                  label={t(usualModel)}
                  selected={helper.model === null}
                  separator={list.length > 0}
                  onSelect={() => choose(providerId, null)}
                />
                {list.map(({ id, name }, index) => (
                  <ChoiceRow
                    key={id}
                    label={name}
                    selected={helper.model === id}
                    separator={index < list.length - 1}
                    onSelect={() => choose(providerId, id)}
                  />
                ))}
              </GroupCard>
            </>
          )}
        </>
      ) : null}
    </SettingsPage>
  )
}
