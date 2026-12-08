import { Alert } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { AccessLevel } from '@mood-code/protocol'
import { router } from 'expo-router'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { ChoiceRow, Footnote } from '@/features/settings/rows'
import {
  ServerNotice,
  changeServerSetting,
  useModelOptions,
  useServerSettingsScreen
} from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

const ACCESS_LEVELS: readonly { value: AccessLevel; label: MessageDescriptor; description: MessageDescriptor }[] = [
  { value: 'supervised', label: msg`Supervised`, description: msg`Ask before commands and file changes.` },
  {
    value: 'autoEdits',
    label: msg`Auto-accept edits`,
    description: msg`Auto-approve edits, ask before other actions.`
  },
  {
    value: 'auto',
    label: msg`Auto`,
    description: msg`Supported providers approve routine actions; others still ask.`
  },
  { value: 'full', label: msg`Full access`, description: msg`Allow commands and edits without prompts.` }
]

function setAccess(access: AccessLevel) {
  const current = useServerSettings.getState().settings
  if (current) setServerSettings({ ...current, access })
  void changeServerSetting({ setting: 'access', access })
}

export default function NewThreadsScreen() {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const providers = useModelOptions()

  const chooseAccess = (access: AccessLevel) => {
    if (access !== 'full') {
      setAccess(access)
      return
    }
    Alert.alert(
      t`Give new threads full access?`,
      t`Agents in new threads will run commands and change files without asking. Use it only in projects you trust.`,
      [
        { text: t`Cancel`, style: 'cancel' },
        { text: t`Full access`, style: 'destructive', onPress: () => setAccess('full') }
      ]
    )
  }

  const pick = settings?.defaultModel ?? null
  const account = settings?.accounts.find((candidate) => candidate.id === pick?.providerId)
  const model = providers
    ?.find((provider) => provider.id === pick?.providerId)
    ?.models.find((candidate) => candidate.id === pick?.model)
  const modelName = model?.name ?? pick?.model ?? null
  const accountName = account?.name ?? null
  const modelValue = (() => {
    if (!accountName) return t`Not set`
    if (!modelName) return t`${accountName} · CLI default`
    return `${accountName} · ${modelName}`
  })()

  return (
    <SettingsPage title={t`New threads`}>
      <ServerNotice connected={connected} supported={supported} />
      {settings ? (
        <>
          <SectionHeader title={t`Default workspace`} />
          <GroupCard>
            <ChoiceRow
              label={t`Current checkout`}
              description={t`Start new threads in the project’s own folder.`}
              selected
              onSelect={() => undefined}
            />
          </GroupCard>
          <Footnote>
            {t`A project can start its threads in a new worktree instead: turn that on for it on the computer, in Settings → Projects → Worktrees. The new thread sheet follows it.`}
          </Footnote>

          <SectionHeader title={t`Default model`} />
          <GroupCard>
            <GroupRow
              icon='newThread'
              label={t`Model`}
              value={modelValue}
              chevron
              onPress={() => router.push('/settings/default-model')}
            />
          </GroupCard>

          <SectionHeader title={t`Default permissions`} />
          <GroupCard>
            {ACCESS_LEVELS.map((level, index) => (
              <ChoiceRow
                key={level.value}
                label={t(level.label)}
                description={t(level.description)}
                selected={settings.access === level.value}
                separator={index < ACCESS_LEVELS.length - 1}
                onSelect={() => chooseAccess(level.value)}
              />
            ))}
          </GroupCard>
          <Footnote>{t`The composer on the desktop can still change a thread’s access.`}</Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
