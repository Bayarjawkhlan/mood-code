import { type ReactNode, useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_WORKTREES } from '@mood-code/protocol'
import { THEME_FAMILIES } from '@mood-code/themes'
import { router } from 'expo-router'

import { GroupCard, GroupRow } from '@/components/grouped'
import { Icon, type IconName } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { Txt } from '@/components/text'
import { APP_VERSION } from '@/connection/session'
import { useHasLock } from '@/features/security/confirm-identity'
import { ASK_LABELS } from '@/features/security/labels'
import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import { LANGUAGE_NAMES, languageName } from '@/features/settings/languages'
import { type SettingsPart, searchSettings } from '@/features/settings/search'
import { useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { type TogglePage, countOn } from '@/features/settings/toggles'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

function Part({
  icon,
  title,
  detail,
  children
}: {
  icon: IconName
  title: string
  detail: string
  children: ReactNode
}) {
  const theme = useTheme()
  return (
    <View style={{ paddingTop: 28, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 23 }}>
        <Icon name={icon} size={22} color={theme.textSecondary} />
        <View style={{ flex: 1 }}>
          <Txt variant='navTitle' weight='semibold' numberOfLines={1} accessibilityRole='header'>
            {title}
          </Txt>
          <Txt variant='caption' tone='secondary'>
            {detail}
          </Txt>
        </View>
      </View>
      {children}
    </View>
  )
}

export default function SettingsScreen() {
  const { t } = useLingui()
  const desktop = useActiveDesktop()
  const settings = useConnection((state) => state.settings)
  const hello = useConnection((state) => state.hello)
  const hasWorktrees = useCapability(CAPABILITY_WORKTREES)
  const { connected, settings: server } = useServerSettingsScreen({ quiet: true })
  const locked = useHasLock()
  const [query, setQuery] = useState('')

  const desktopName = desktop?.machineName ?? t`This computer`
  const values = new Map(server?.toggles.map((toggle) => [toggle.key, toggle.value]))
  const partNames: Record<SettingsPart, string> = { phone: t`This phone`, desktop: desktopName }

  const theme = THEME_FAMILIES.find((family) => family.id === settings.theme)?.label ?? ''
  const scheme = { system: t`System`, light: t`Light`, dark: t`Dark` }[settings.appearance]
  const alertsOn = Number(settings.alertApprovals) + Number(settings.alertFinished)
  const grouping = settings.threadGrouping === 'project' ? t`By project` : t`One list`
  const access = ACCESS_LEVELS.find((level) => level.value === server?.access)
  const accounts = server?.accounts.length
  const ofTotal = (on: number, total: number) => t`${on} of ${total} on`
  const togglesOn = (page: TogglePage) => {
    const { on, total } = countOn(page, values)
    return total === 0 ? undefined : ofTotal(on, total)
  }

  const matches = searchSettings(t, query, {
    toggle: (toggle) => server !== null && !values.has(toggle),
    capability: (capability) => !(hello?.capabilities.includes(capability) ?? false)
  })

  const results =
    matches.length === 0 ? (
      <Txt variant='meta' tone='secondary' style={{ textAlign: 'center', paddingTop: 32, paddingHorizontal: 40 }}>
        {t`No setting matches.`}
      </Txt>
    ) : (
      <GroupCard style={{ marginTop: 16 }}>
        {matches.map((match, index) => (
          <GroupRow
            key={match.id}
            icon={match.part === 'phone' ? 'phone' : 'desktop'}
            label={match.label}
            subtitle={[partNames[match.part], match.screen].filter(Boolean).join(' · ')}
            chevron
            separator={index < matches.length - 1}
            onPress={() => router.push(match.href)}
          />
        ))}
      </GroupCard>
    )

  const parts = (
    <>
      <Part icon='phone' title={partNames.phone} detail={t`Kept on this phone only.`}>
        <GroupCard>
          <GroupRow
            icon='palette'
            label={t`Appearance`}
            value={`${theme} · ${scheme}`}
            chevron
            onPress={() => router.push('/settings/appearance')}
          />
          <GroupRow
            icon='globe'
            label={t`Language`}
            value={settings.language === 'system' ? t`Match system` : LANGUAGE_NAMES[settings.language]}
            chevron
            onPress={() => router.push('/settings/language')}
          />
          <GroupRow
            icon='keyboard'
            label={t`Keyboard`}
            value={settings.returnKey === 'send' ? t`Send message` : t`Insert new line`}
            chevron
            onPress={() => router.push('/settings/keyboard')}
          />
          <GroupRow
            icon='mic'
            label={t`Microphone`}
            value={settings.dictationLanguage ? languageName(settings.dictationLanguage) : t`Phone language`}
            chevron
            onPress={() => router.push('/settings/microphone')}
          />
        </GroupCard>
        <GroupCard>
          <GroupRow
            icon='bell'
            label={t`Notifications`}
            value={ofTotal(alertsOn, 2)}
            chevron
            onPress={() => router.push('/settings/notifications')}
          />
          <GroupRow
            icon='shield'
            label={t`Security`}
            value={locked === false ? t`No lock is set` : t(ASK_LABELS[settings.identityAsk])}
            chevron
            onPress={() => router.push('/settings/security')}
          />
        </GroupCard>
        <GroupCard>
          <GroupRow
            icon='stack'
            label={t`Organization`}
            value={grouping}
            chevron
            onPress={() => router.push('/settings/organization')}
          />
          <GroupRow
            icon='bubble'
            label={t`Thread behavior`}
            value={ofTotal(Number(settings.confirmSettle) + Number(settings.openLastThread), 2)}
            chevron
            onPress={() => router.push('/settings/thread-behavior')}
          />
        </GroupCard>
        <GroupCard>
          <GroupRow
            icon='network'
            label={t`Environments`}
            value={desktop?.machineName}
            chevron
            onPress={() => router.push('/settings/environments')}
          />
          <GroupRow
            icon='info'
            label={t`About Mood Code`}
            value={APP_VERSION}
            chevron
            onPress={() => router.push('/settings/about')}
          />
        </GroupCard>
      </Part>

      <Part
        icon='desktop'
        title={partNames.desktop}
        detail={
          connected
            ? t`Changes Mood Code on the computer, for every device.`
            : t`Not connected. These settings show once it is.`
        }
      >
        <GroupCard>
          <GroupRow
            icon='newThread'
            label={t`New threads`}
            value={access ? t(access.label) : undefined}
            chevron
            onPress={() => router.push('/settings/new-threads')}
          />
          <GroupRow
            icon='agentBehavior'
            label={t`Agent behavior`}
            value={togglesOn('agentBehavior')}
            chevron
            onPress={() => router.push('/settings/agent-behavior')}
          />
          <GroupRow
            icon='branch'
            label={t`Source control`}
            value={togglesOn('sourceControl')}
            chevron
            onPress={() => router.push('/settings/source-control')}
          />
          <GroupRow
            icon='person'
            label={t`Provider accounts`}
            value={accounts === undefined ? undefined : String(accounts)}
            chevron
            onPress={() => router.push('/settings/provider-accounts')}
          />
        </GroupCard>
        <GroupCard>
          <GroupRow
            icon='archive'
            label={t`Archived threads`}
            chevron
            onPress={() => router.push('/settings/archived')}
          />
          {hasWorktrees ? (
            <GroupRow icon='worktree' label={t`Worktrees`} chevron onPress={() => router.push('/settings/worktrees')} />
          ) : null}
          <GroupRow icon='chart' label={t`Usage`} chevron onPress={() => router.push('/settings/usage')} />
          <GroupRow
            icon='wrench'
            label={t`Maintenance`}
            value={togglesOn('maintenance')}
            chevron
            onPress={() => router.push('/settings/maintenance')}
          />
        </GroupCard>
      </Part>
    </>
  )

  return (
    <SettingsPage title={t`Settings`} root>
      <View style={{ paddingHorizontal: 17, paddingTop: 4 }}>
        <SearchField value={query} onChangeText={setQuery} placeholder={t`Search settings`} style={{ height: 44 }} />
      </View>
      {query.trim() === '' ? parts : results}
    </SettingsPage>
  )
}
