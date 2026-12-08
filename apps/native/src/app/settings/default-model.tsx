import { useLingui } from '@lingui/react/macro'
import type { ModelPick } from '@mood-code/protocol'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { ChoiceRow, Footnote, Notice } from '@/features/settings/rows'
import {
  ServerNotice,
  changeServerSetting,
  useModelOptions,
  useServerSettingsScreen
} from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

function choose(pick: ModelPick) {
  const current = useServerSettings.getState().settings
  if (current) setServerSettings({ ...current, defaultModel: pick })
  void changeServerSetting({ setting: 'defaultModel', pick })
}

export default function DefaultModelScreen() {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const providers = useModelOptions()
  const current = settings?.defaultModel ?? null

  const isCurrent = (providerId: string, model: string | null) =>
    current?.providerId === providerId && (current.model ?? null) === model

  return (
    <SettingsPage title={t`Default model`}>
      <ServerNotice connected={connected} supported={supported} />
      {settings && providers?.length === 0 ? (
        <Notice title={t`No accounts to choose from`} message={t`Turn on a provider on the desktop, then come back.`} />
      ) : null}
      {settings && providers
        ? providers.map((provider) => (
            <ProviderSection
              key={provider.id}
              title={provider.name}
              options={[
                { model: null, label: t`CLI default` },
                ...provider.models.map((model) => ({ model: model.id, label: model.name }))
              ]}
              isCurrent={(model) => isCurrent(provider.id, model)}
              onChoose={(model) =>
                choose({
                  providerId: provider.id,
                  model,
                  effort: current?.providerId === provider.id && current.model === model ? current.effort : null
                })
              }
            />
          ))
        : null}
      {settings && providers && providers.length > 0 ? (
        <Footnote>{t`New threads start with this account and model. The desktop’s project settings can override it.`}</Footnote>
      ) : null}
    </SettingsPage>
  )
}

type SectionProps = {
  title: string
  options: readonly { model: string | null; label: string }[]
  isCurrent: (model: string | null) => boolean
  onChoose: (model: string | null) => void
}

function ProviderSection({ title, options, isCurrent, onChoose }: SectionProps) {
  return (
    <>
      <SectionHeader title={title} />
      <GroupCard>
        {options.map((option, index) => (
          <ChoiceRow
            key={option.model ?? ''}
            label={option.label}
            selected={isCurrent(option.model)}
            separator={index < options.length - 1}
            onSelect={() => onChoose(option.model)}
          />
        ))}
      </GroupCard>
    </>
  )
}
