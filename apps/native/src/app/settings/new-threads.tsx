import { useLingui } from '@lingui/react/macro'
import { type AccessLevel, CAPABILITY_PROJECTS } from '@mood-code/protocol'
import { router } from 'expo-router'

import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import { ChoiceRow, Footnote } from '@/features/settings/rows'
import {
  ServerNotice,
  changeServerSetting,
  useModelOptions,
  useServerSettingsScreen
} from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { useCapability } from '@/stores/connection'
import { setServerSettings, useServerSettings } from '@/stores/server-settings'

function setAccess(access: AccessLevel) {
  const current = useServerSettings.getState().settings
  if (current) setServerSettings({ ...current, access })
  void changeServerSetting({ setting: 'access', access })
}

export default function NewThreadsScreen() {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  const providers = useModelOptions()
  const canProjects = useCapability(CAPABILITY_PROJECTS)

  const chooseAccess = async (access: AccessLevel) => {
    const isAllowed =
      access !== 'full' ||
      (await confirmFullAccess(
        t`Give new threads full access?`,
        t`Agents in new threads will run commands and change files without asking. Use it only in projects you trust.`
      ))
    if (isAllowed) setAccess(access)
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
              label={t`Main folder`}
              description={t`Start new threads in the project’s own folder.`}
              selected
              onSelect={() => undefined}
            />
          </GroupCard>
          <Footnote>
            {canProjects
              ? t`A project can start its threads in a new worktree instead, and with its own agent and access: open the menu of the project in the drawer, choose “Open project” and look under “New threads start with”.`
              : t`A project can start its threads in a new worktree instead: turn that on for it on the computer, in Settings → Projects → Worktrees. The new thread sheet follows it.`}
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
                onSelect={() => void chooseAccess(level.value)}
              />
            ))}
          </GroupCard>
          <Footnote>{t`A thread’s own access is changed above its message box.`}</Footnote>
        </>
      ) : null}
    </SettingsPage>
  )
}
