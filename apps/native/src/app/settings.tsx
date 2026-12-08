import { useEffect, useState } from 'react'

import { Alert, ScrollView, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { PROTOCOL_VERSION } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { Icon, type IconName } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { APP_VERSION, forgetDesktop, setAppearance, setLanguage, switchDesktop } from '@/connection/session'
import { type Appearance, type DesktopRecord, loadDeviceKey } from '@/connection/storage'
import { showActions } from '@/lib/action-sheet'
import { keyFingerprint } from '@/lib/fingerprint'
import { isTailscaleHost } from '@/lib/pair-link'
import { timeAgo } from '@/lib/time'
import type { Language, Translate } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const APPEARANCES: { value: Appearance; label: MessageDescriptor; icon: IconName }[] = [
  { value: 'system', label: msg`Match system`, icon: 'halfCircle' },
  { value: 'light', label: msg`Light`, icon: 'sun' },
  { value: 'dark', label: msg`Dark`, icon: 'moon' }
]

// Language names stay in their own language, so someone stuck in the wrong one can still find theirs.
const LANGUAGES: { value: Exclude<Language, 'system'>; name: string }[] = [
  { value: 'en', name: 'English' },
  { value: 'de', name: 'Deutsch' }
]

function desktopSubtitle(
  t: Translate,
  desktop: DesktopRecord,
  active: boolean,
  status: ReturnType<typeof useConnection.getState>['status']
) {
  if (active && status.kind === 'connected')
    return status.route === 'tailscale' ? t(msg`Connected · Tailscale`) : t(msg`Connected · Local network`)
  if (active && status.kind === 'connecting') return t(msg`Connecting…`)
  if (!desktop.lastSeenAt) {
    const ago = timeAgo(t, desktop.pairedAt)
    return t(msg`Paired ${ago}`)
  }
  const ago = timeAgo(t, desktop.lastSeenAt)
  return desktop.lastGoodHost && isTailscaleHost(desktop.lastGoodHost)
    ? t(msg`Last seen ${ago} · Tailscale`)
    : t(msg`Last seen ${ago}`)
}

function confirmForget(t: Translate, desktop: DesktopRecord) {
  const name = desktop.machineName
  Alert.alert(
    t(msg`Remove ${name}?`),
    t(
      msg`This phone forgets the desktop and its key. To use it again, pair from the desktop’s Settings → Devices. Also remove this phone there.`
    ),
    [
      { text: t(msg`Cancel`), style: 'cancel' },
      { text: t(msg`Remove`), style: 'destructive', onPress: () => void forgetDesktop(desktop.id) }
    ]
  )
}

export default function SettingsSheet() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const desktops = useConnection((state) => state.desktops)
  const activeId = useConnection((state) => state.settings.activeDesktopId)
  const appearance = useConnection((state) => state.settings.appearance)
  const language = useConnection((state) => state.settings.language)
  const status = useConnection((state) => state.status)
  const hello = useConnection((state) => state.hello)
  const [fingerprint, setFingerprint] = useState<string | null>(null)

  useEffect(() => {
    void loadDeviceKey().then((key) => (key ? keyFingerprint(key.publicKey).then(setFingerprint) : undefined))
  }, [])

  const desktopActions = (desktop: DesktopRecord) =>
    showActions(desktop.machineName, [
      ...(desktop.id === activeId ? [] : [{ label: t`Use this desktop`, onPress: () => switchDesktop(desktop.id) }]),
      { label: t`Remove desktop`, destructive: true, onPress: () => confirmForget(t, desktop) }
    ])

  return (
    <View style={{ flex: 1 }}>
      {/* The header lives inside the ScrollView: a form sheet stretches its ScrollView over any sibling above it. */}
      <ScrollView stickyHeaderIndices={[0]} contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <View style={{ backgroundColor: theme.background }}>
          <SheetHeader
            title={t`Settings`}
            right={<GlassCircle icon='close' label={t`Close`} onPress={() => router.back()} />}
          />
        </View>
        <SectionHeader title={t`Desktops`} />
        <GroupCard>
          {desktops.map((desktop) => {
            const active = desktop.id === activeId
            return (
              <GroupRow
                key={desktop.id}
                icon='desktop'
                label={desktop.machineName}
                subtitle={desktopSubtitle(t, desktop, active, status)}
                trailing={active ? <Icon name='check' size={16} color={theme.tint} weight='semibold' /> : undefined}
                onPress={() => desktopActions(desktop)}
              />
            )
          })}
          <GroupRow
            icon='plus'
            label={t`Pair another desktop`}
            chevron
            onPress={() => {
              router.dismiss()
              router.push('/welcome')
            }}
          />
        </GroupCard>

        <SectionHeader title={t`Appearance`} />
        <GroupCard>
          {APPEARANCES.map((option) => (
            <GroupRow
              key={option.value}
              icon={option.icon}
              label={t(option.label)}
              trailing={
                appearance === option.value ? (
                  <Icon name='check' size={16} color={theme.tint} weight='semibold' />
                ) : undefined
              }
              onPress={() => setAppearance(option.value)}
            />
          ))}
        </GroupCard>

        <SectionHeader title={t`Language`} />
        <GroupCard>
          <GroupRow
            icon='globe'
            label={t`Match system`}
            trailing={
              language === 'system' ? <Icon name='check' size={16} color={theme.tint} weight='semibold' /> : undefined
            }
            onPress={() => setLanguage('system')}
          />
          {LANGUAGES.map((option) => (
            <GroupRow
              key={option.value}
              label={option.name}
              trailing={
                language === option.value ? (
                  <Icon name='check' size={16} color={theme.tint} weight='semibold' />
                ) : undefined
              }
              onPress={() => setLanguage(option.value)}
            />
          ))}
        </GroupCard>

        <SectionHeader title={t`Security`} />
        <GroupCard>
          <GroupRow
            icon='shield'
            label={t`This phone’s key`}
            value={fingerprint ? `${fingerprint.slice(0, 4)} ${fingerprint.slice(4)}` : '—'}
          />
        </GroupCard>
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
          <Trans>The desktop shows the same code under Settings → Devices.</Trans>
        </Txt>

        <SectionHeader title={t`About`} />
        <GroupCard>
          <GroupRow icon='info' label='Mood Code' value={APP_VERSION} />
          <GroupRow icon='link' label={t`Protocol`} value={`v${PROTOCOL_VERSION}`} />
          <GroupRow icon='desktop' label={t`Desktop app`} value={hello ? hello.appVersion : t`Not connected`} />
          <GroupRow icon='license' label={t`Licenses`} chevron onPress={() => router.push('/licenses')} />
        </GroupCard>
      </ScrollView>
    </View>
  )
}
